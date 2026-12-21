import { randomUUID } from "node:crypto";
import { getDb, now } from "../../lib/db";
import { authorizeFinance } from "../../server/auth/finance-authorization";
import { FinanceError, type FinanceActor } from "./types";
import { readAccountBalance, requireSufficientFunds } from "./accounts";
import { financeBalanceWarnings } from "./reservations";
import { validateTransactionClassifications, insertTransaction, readTransaction } from "./activity";
import { readObligation, checkObligationVersion, insertObligationPayment } from "./obligations";
import { postObligationPaymentSchema } from "./obligation-types";
import { decimalCents } from "./money";
import { parseFinance, financeMutation } from "./mutations";
import { createPlanSchema, getPlanSchema, listPlansSchema, updatePlanSchema, planActionSchema, postPlanSchema, matchPlanSchema, type FinancePlan, type PlanPage, type SatisfiedPlan } from "./planning-types";

const selection = `SELECT p.*, a.name AS account_name, c.name AS category_name, t.amount_cents AS recorded_amount_cents,
  t.transaction_date AS recorded_date, t.account_id AS recorded_account_id, ta.name AS recorded_account_name FROM finance_plans p
  JOIN finance_accounts a ON a.id = p.account_id LEFT JOIN finance_classifications c ON c.id = p.category_id
  LEFT JOIN finance_transactions t ON t.id = p.transaction_id AND p.status = 'satisfied' LEFT JOIN finance_accounts ta ON ta.id = t.account_id`;
type PlanRow = Omit<FinancePlan, "currency" | "tag_ids" | "handling"> & {
  automatic_eligible: number; text: string; tag_ids: string; created_at: number; updated_at: number; schedule_generation: number | null;
  cancel_reason: "skipped" | "boundary" | "cadence" | "paused" | null;
};
function fromRow(row: PlanRow, details: boolean): FinancePlan {
  const { text, tag_ids, created_at, updated_at, ...compact } = row;
  Reflect.deleteProperty(compact, "schedule_generation");
  Reflect.deleteProperty(compact, "cancel_reason");
  Reflect.deleteProperty(compact, "automatic_posted");
  Reflect.deleteProperty(compact, "slot_index");
  Reflect.deleteProperty(compact, "automatic_eligible");
  return { ...compact, handling: row.automatic_eligible ? "automatic" : "manual", currency: "PHP", ...(details ? { text, tag_ids: JSON.parse(tag_ids) as string[], created_at, updated_at } : {}) };
}
export function readPlan(id: string, details = false): FinancePlan {
  const row = getDb().prepare(`${selection} WHERE p.id = ?`).get(id) as PlanRow | undefined;
  if (!row) throw new FinanceError("Plan not found", 404, "not_found");
  return fromRow(row, details);
}
export function getPlan(actor: FinanceActor, id: string, input: unknown = {}): FinancePlan {
  authorizeFinance(actor, "finance:read");
  const query = parseFinance(getPlanSchema, { ...input as object, id });
  return readPlan(query.id, query.include_details);
}
export function listAttentionPlans(actor: FinanceActor, input: { through_date: string; limit: number }) {
  authorizeFinance(actor, "finance:read");
  const db = getDb();
  return db.transaction(() => {
    const where = "WHERE p.status = 'pending' AND p.due_date <= ?";
    const { total } = db.prepare(`SELECT COUNT(*) AS total FROM finance_plans p ${where}`).get(input.through_date) as { total: number };
    const rows = db.prepare(`${selection} ${where}
      ORDER BY p.due_date, COALESCE(c.name, CASE p.type WHEN 'income' THEN 'Income plan' ELSE 'Expense plan' END), p.id LIMIT ?`)
      .all(input.through_date, input.limit) as PlanRow[];
    return { plans: rows.map(row => fromRow(row, false)), total };
  })();
}

export function listPlans(actor: FinanceActor, input: unknown = {}): PlanPage {
  authorizeFinance(actor, "finance:read");
  const query = parseFinance(listPlansSchema, input), clauses: string[] = [], values: (string | number)[] = [];
  for (const key of ["type", "account_id", "schedule_id"] as const) if (query[key]) { clauses.push(`p.${key} = ?`); values.push(query[key]!); }
  if (query.status !== "all") { clauses.push("p.status = ?"); values.push(query.status); }
  else if (query.schedule_id) { clauses.push("COALESCE(p.cancel_reason, '') <> 'paused'"); }
  if (query.date_from) { clauses.push("p.due_date >= ?"); values.push(query.date_from); }
  if (query.date_to) { clauses.push("p.due_date <= ?"); values.push(query.date_to); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", db = getDb();
  return db.transaction(() => {
    const { total } = db.prepare(`SELECT COUNT(*) AS total FROM finance_plans p ${where}`).get(...values) as { total: number };
    const direction = query.order === "newest" ? "DESC" : "ASC";
    const rows = db.prepare(`${selection} ${where} ORDER BY p.due_date ${direction}, p.id ${direction} LIMIT ? OFFSET ?`).all(...values, query.limit, query.offset) as PlanRow[];
    return { plans: rows.map(row => fromRow(row, query.include_details)), total, limit: query.limit, offset: query.offset };
  })();
}
export function pendingPlan(id: string, version: number) {
  const plan = readPlan(id, true);
  if (plan.version !== version || plan.version === Number.MAX_SAFE_INTEGER) throw new FinanceError("Plan changed; refresh before editing", 409, "version_conflict");
  if (plan.status !== "pending") throw new FinanceError("Only pending plans can be changed or satisfied", 409, "not_pending");
  return plan;
}
export function validatePlanAccount(id: string, type: "income" | "expense", obligationId?: string | null) {
  const account = readAccountBalance(id), cardAllowed = type === "expense" && !obligationId;
  if (account.archived || !(account.kind === "money" || (account.kind === "credit" && cardAllowed)))
    throw new FinanceError(cardAllowed ? "Choose an active money or credit account" : "Choose an active money account", 400, "invalid_account");
  return account;
}
export function positiveAmount(value: string) {
  const amount = decimalCents(value);
  if (amount <= 0) throw new FinanceError("Amount must be greater than zero", 400, "invalid_input");
  return amount;
}
export function validatePlanObligation(id: string | null | undefined, type: "income" | "expense") {
  if (!id) return;
  const obligation = readObligation(id);
  if (obligation.archived || (obligation.kind === "debt" ? "expense" : "income") !== type)
    throw new FinanceError("Choose a compatible active debt or receivable", 400, "invalid_obligation");
}
export function createPlan(actor: FinanceActor, input: unknown): { plan: FinancePlan } {
  authorizeFinance(actor, "finance:write");
  const { request_id, ...payload } = parseFinance(createPlanSchema, input), amount = positiveAmount(payload.amount);
  return financeMutation(actor, request_id, "plan.create", payload, () => {
    validatePlanAccount(payload.account_id, payload.type); validateTransactionClassifications(payload);
    const id = randomUUID(), timestamp = now();
    getDb().prepare("INSERT INTO finance_plans (id,type,account_id,amount_cents,due_date,category_id,subcategory_id,text,tag_ids,created_at,updated_at,logged_time,timezone) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, payload.type, payload.account_id, amount, payload.due_date, payload.category_id, payload.subcategory_id, payload.text, JSON.stringify(payload.tag_ids), timestamp, timestamp, payload.logged_time, payload.timezone);
    return { result: { plan: readPlan(id) }, affectedIds: [id], before: null, after: readPlan(id, true) };
  });
}
export function updatePlan(actor: FinanceActor, id: string, input: unknown): { plan: FinancePlan } {
  authorizeFinance(actor, "finance:write"); parseFinance(getPlanSchema, { id });
  const { request_id, ...patch } = parseFinance(updatePlanSchema, input);
  return financeMutation(actor, request_id, "plan.update", { id, ...patch }, () => {
    const before = pendingPlan(id, patch.version);
    const after = { ...before, ...patch, amount_cents: patch.amount === undefined ? before.amount_cents : positiveAmount(patch.amount), tag_ids: patch.tag_ids ?? before.tag_ids ?? [] };
    if (after.obligation_id && !before.schedule_id) throw new FinanceError("Payment reminders require a recurring occurrence", 400, "invalid_obligation");
    validatePlanObligation(after.obligation_id, after.type);
    if (after.account_id !== before.account_id || after.type !== before.type || after.obligation_id !== before.obligation_id) validatePlanAccount(after.account_id, after.type, after.obligation_id);
    if (patch.type !== undefined || patch.category_id !== undefined || patch.subcategory_id !== undefined || patch.tag_ids !== undefined) validateTransactionClassifications(after);
    getDb().prepare("UPDATE finance_plans SET type=?,account_id=?,amount_cents=?,due_date=?,category_id=?,subcategory_id=?,text=?,tag_ids=?,obligation_id=?,logged_time=?,timezone=?,automatic_eligible=CASE WHEN ? IS NULL THEN automatic_eligible ELSE 0 END,version=version+1,updated_at=? WHERE id=?")
      .run(after.type, after.account_id, after.amount_cents, after.due_date, after.category_id, after.subcategory_id, after.text ?? "", JSON.stringify(after.tag_ids), after.obligation_id, after.logged_time, after.timezone, after.obligation_id, now(), id);
    return { result: { plan: readPlan(id) }, affectedIds: [id], before, after: readPlan(id, true) };
  });
}
function satisfy(plan: FinancePlan, transactionId: string): SatisfiedPlan {
  getDb().prepare("UPDATE finance_plans SET status='satisfied',transaction_id=?,automatic_posted=1,version=version+1,updated_at=? WHERE id=?").run(transactionId, now(), plan.id);
  const transaction = readTransaction(transactionId, false), balance = readAccountBalance(transaction.account_id).balance_cents;
  return { plan: readPlan(plan.id), transaction, balance_cents: balance, ...financeBalanceWarnings([{ account_id: transaction.account_id, balance_cents: balance }]) };
}
export function postPlan(actor: FinanceActor, id: string, input: unknown): SatisfiedPlan {
  authorizeFinance(actor, "finance:write"); parseFinance(getPlanSchema, { id });
  const { request_id, ...payload } = parseFinance(postPlanSchema, input), amount = positiveAmount(payload.amount);
  return financeMutation(actor, request_id, "plan.post", { id, ...payload }, () => {
    const before = pendingPlan(id, payload.version);
    if (before.obligation_id) {
      validatePlanObligation(before.obligation_id, before.type);
      const payment = insertObligationPayment(parseFinance(postObligationPaymentSchema, {
        request_id, obligation_id: before.obligation_id, obligation_version: payload.obligation_version,
        account_id: payload.account_id, amount: payload.amount, transaction_date: payload.transaction_date,
        text: before.text ?? "", fee: payload.fee, cash_activity_id: payload.cash_activity_id, cash_activity_version: payload.cash_activity_version,
      }));
      const result = { ...satisfy(before, payment.result.transaction.id), obligation: payment.result.obligation, fee: payment.result.fee };
      return { result, affectedIds: [id, ...payment.affectedIds], before: { plan: before, ...payment.before },
        after: { ...payment.after, plan: result.plan } };
    }
    if (payload.obligation_version !== undefined || payload.fee || payload.cash_activity_id || payload.cash_activity_version !== undefined)
      throw new FinanceError("Payment review fields require an obligation reminder", 400, "invalid_input");
    const account = validatePlanAccount(payload.account_id, before.type);
    if (before.type === "expense") requireSufficientFunds(account, amount);
    validateTransactionClassifications({ ...before, tag_ids: before.tag_ids ?? [] });
    const transactionId = insertTransaction({ type: before.type, account_id: payload.account_id, amount_cents: amount,
      transaction_date: payload.transaction_date, category_id: before.category_id, subcategory_id: before.subcategory_id,
      text: before.text ?? "", tag_ids: before.tag_ids ?? [] });
    const result = satisfy(before, transactionId);
    return { result, affectedIds: [id, transactionId, payload.account_id], before: { plan: before, transaction: null }, after: { ...result, transaction: readTransaction(transactionId, true) } };
  });
}
export function matchPlan(actor: FinanceActor, id: string, input: unknown): SatisfiedPlan {
  authorizeFinance(actor, "finance:write"); parseFinance(getPlanSchema, { id });
  const { request_id, ...payload } = parseFinance(matchPlanSchema, input);
  return financeMutation(actor, request_id, "plan.match", { id, ...payload }, () => {
    const before = pendingPlan(id, payload.version), transaction = readTransaction(payload.transaction_id, true), db = getDb();
    if (before.obligation_id) {
      const obligation = readObligation(before.obligation_id);
      checkObligationVersion(obligation, payload.obligation_version);
      if (!transaction.obligation_payment || transaction.obligation_id !== obligation.id)
        throw new FinanceError("Choose a principal payment of this obligation", 409, "invalid_match");
    } else if (payload.obligation_version !== undefined || transaction.obligation_payment) throw new FinanceError("Payment matching requires its obligation reminder", 409, "invalid_match");
    if (transaction.interest_period_id || transaction.reverted || transaction.type !== before.type || transaction.linked_record_id) throw new FinanceError("Select compatible unreverted activity without another activity link", 409, "invalid_match");
    if (db.prepare("SELECT id FROM finance_plans WHERE transaction_id = ?").get(transaction.id)) throw new FinanceError("Transaction already satisfies a plan", 409, "already_matched");
    if (transaction.version !== payload.transaction_version || transaction.version === Number.MAX_SAFE_INTEGER) throw new FinanceError("Activity changed; refresh before matching", 409, "version_conflict");
    db.prepare("UPDATE finance_transactions SET version=version+1,updated_at=? WHERE id=?").run(now(), transaction.id);
    const result = { ...satisfy(before, transaction.id), ...(before.obligation_id ? { obligation: readObligation(before.obligation_id),
      fee: transaction.fee_transaction_id ? readTransaction(transaction.fee_transaction_id, false) : null } : {}) };
    return { result, affectedIds: [id, transaction.id, transaction.account_id, ...(before.obligation_id ? [before.obligation_id] : [])], before: { plan: before, transaction, ...(result.obligation ? { obligation: result.obligation } : {}) }, after: { ...result, transaction: readTransaction(transaction.id, true) } };
  });
}
export function reopenPlanForTransaction(transactionId: string): { before: FinancePlan; after: FinancePlan } | null {
  const db = getDb(), row = db.prepare("SELECT id FROM finance_plans WHERE transaction_id = ? AND status = 'satisfied'").get(transactionId) as { id: string } | undefined;
  if (!row) return null;
  const before = readPlan(row.id, true);
  // Deleting a schedule must not revive its payments when recorded cash is reverted.
  if (before.schedule_id && db.prepare("SELECT id FROM finance_schedules WHERE id=? AND deleted_at IS NOT NULL").get(before.schedule_id)) {
    if (before.version === Number.MAX_SAFE_INTEGER) throw new FinanceError("Plan version limit reached", 409, "version_conflict");
    db.prepare("UPDATE finance_plans SET status='cancelled',transaction_id=NULL,cancel_reason='boundary',automatic_eligible=0,version=version+1,updated_at=? WHERE id=?").run(now(), row.id);
    return { before, after: readPlan(row.id) };
  }
  if (before.version === Number.MAX_SAFE_INTEGER) throw new FinanceError("Plan version limit reached", 409, "version_conflict");
  db.prepare("UPDATE finance_plans SET status='pending',transaction_id=NULL,automatic_eligible=0,version=version+1,updated_at=? WHERE id=?").run(now(), row.id);
  return { before, after: readPlan(row.id) };
}
export function cancelPlan(actor: FinanceActor, id: string, input: unknown): { plan: FinancePlan } {
  authorizeFinance(actor, "finance:write"); parseFinance(getPlanSchema, { id });
  const { request_id, ...payload } = parseFinance(planActionSchema, input);
  return financeMutation(actor, request_id, "plan.cancel", { id, ...payload }, () => {
    const before = pendingPlan(id, payload.version);
    getDb().prepare("UPDATE finance_plans SET status='cancelled',cancel_reason='skipped',version=version+1,updated_at=? WHERE id=?").run(now(), id);
    return { result: { plan: readPlan(id) }, affectedIds: [id], before, after: readPlan(id, true) };
  });
}
