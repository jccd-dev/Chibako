"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createObligationSchema, updateObligationSchema, postObligationMovementSchema, postObligationPaymentSchema, closeObligationSchema, type FinanceObligation, type FinanceObligationList, type FinanceObligationHistory, type PostedObligationPayment } from "./obligation-types";
import type { ActivityPage, FinanceTransaction } from "./activity-types";
import { financeJson } from "./client-json";
import { decimalCents } from "./money";
import { financeBalanceShortfall } from "./balance-gate";
import { decimalPHPInput, localCalendarDate, formatPHP } from "./presentation";
import type { FinanceActivityController } from "./use-finance-activity";
import { notifyFinanceChanged, useOnFinanceChanged } from "./finance-changed";

export function useFinanceObligations(activity: FinanceActivityController) {
  const [page, setPage] = useState<FinanceObligationList | null>(null);
  const [archived, setArchived] = useState(false), [overdue, setOverdue] = useState(false), [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState("");
  const [panel, setPanel] = useState<"create" | "definition" | "movement" | "payment" | "closure" | null>(null), [editing, setEditing] = useState<FinanceObligation | null>(null);
  const [inspecting, setInspecting] = useState(false), [inspectError, setInspectError] = useState("");
  const [kind, setKind] = useState<"debt" | "receivable">("debt");
  const [name, setName] = useState(""), [alreadyPaid, setAlreadyPaid] = useState(""), [dueDate, setDueDate] = useState("");
  const [counterparty, setCounterparty] = useState<FinanceObligation["counterparty_type"]>(null), [notes, setNotes] = useState("");
  const [amount, setAmount] = useState(""), [accountId, setAccountId] = useState(""), [date, setDate] = useState(localCalendarDate()), [text, setText] = useState("");
  const [busy, setBusy] = useState(false), [saveError, setSaveError] = useState(""), [notice, setNotice] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pSource, setPSource] = useState<"new" | "existing">("new");
  const [pSelected, setPSelected] = useState<FinanceTransaction | null>(null);
  const [pCandidates, setPCandidates] = useState<FinanceTransaction[]>([]);
  const [pTotal, setPTotal] = useState(0), [pOffset, setPOffset] = useState(0), [pLoading, setPLoading] = useState(false), [pError, setPError] = useState("");
  const [history, setHistory] = useState<FinanceObligationHistory | null>(null);
  const [historyOffset, setHistoryOffset] = useState(0), [historyLoading, setHistoryLoading] = useState(false), [historyError, setHistoryError] = useState("");
  const [closeReason, setCloseReason] = useState("");
  const [paymentReview, setPaymentReview] = useState<{ description: string; input: object } | null>(null);
  const [closureReview, setClosureReview] = useState<{ description: string; input: object } | null>(null);
  const sequence = useRef(0), inspection = useRef(0), saving = useRef(false);
  const candidates = useRef(0), historySequence = useRef(0);
  const pending = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const paymentPending = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const closePending = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const deletePending = useRef<{ fingerprint: string; requestId: string } | null>(null);

  async function loadHistory(id: string, nextOffset = 0) {
    const run = ++historySequence.current;
    setHistoryLoading(true); setHistoryError("");
    const total = history?.total ?? 0;
    if (nextOffset > 0 && nextOffset >= total) nextOffset = Math.max(0, Math.floor((total - 1) / 25) * 25);
    try {
      const result = await fetch(`/api/finance/obligations/${id}/history?limit=25&offset=${nextOffset}&include_details=true`).then(financeJson<FinanceObligationHistory>);
      if (run !== historySequence.current) return;
      setHistory(result); setHistoryOffset(nextOffset);
    } catch (error) { if (run === historySequence.current) setHistoryError(error instanceof Error ? error.message : "Could not load payment history."); }
    finally { if (run === historySequence.current) setHistoryLoading(false); }
  }
  // Reloads triggered by a finance change keep the current list on screen; only a new query or `refresh` shows loading.
  const queryKey = `${offset}:${archived}:${overdue}`;
  const [previousQueryKey, setPreviousQueryKey] = useState(queryKey);
  if (previousQueryKey !== queryKey) { setPreviousQueryKey(queryKey); setLoading(true); setLoadError(""); }
  const load = useCallback(async () => {
    const run = ++sequence.current;
    try {
      const result = await fetch(`/api/finance/obligations?limit=25&offset=${offset}&archived=${archived}&overdue=${overdue}`).then(financeJson<FinanceObligationList>);
      if (run !== sequence.current) return;
      if (offset > 0 && offset >= result.total) { setOffset(Math.max(0, Math.floor((result.total - 1) / 25) * 25)); return; }
      setPage(result); setLoadError("");
    } catch (error) { if (run === sequence.current) setLoadError(error instanceof Error ? error.message : "Could not load obligations."); }
    finally { if (run === sequence.current) setLoading(false); }
  }, [offset, archived, overdue]);
  const refresh = useCallback(() => { setLoading(true); setLoadError(""); return load(); }, [load]);
  useEffect(() => {
    const requests = sequence;
    const initial = () => { void load(); };
    initial();
    return () => { requests.current++; };
  }, [load]);
  // Keep the open obligation's balance and money movements current without touching the edit form.
  useOnFinanceChanged(() => {
    void load();
    if (!editing) return;
    const run = inspection.current;
    fetch(`/api/finance/obligations/${editing.id}`).then(financeJson<{ obligation: FinanceObligation }>)
      .then(result => { if (run === inspection.current) setEditing(result.obligation); })
      .catch(error => { if (run === inspection.current) setSaveError(error instanceof Error ? error.message : "Could not refresh obligation."); });
    void loadHistory(editing.id, 0);
  });
  function populate(record: FinanceObligation) { setEditing(record); setKind(record.kind); setName(record.name); setDueDate(record.due_date ?? ""); setCounterparty(record.counterparty_type); setNotes(record.notes); }
  function resetDraft() {
    pending.current = null; paymentPending.current = null; closePending.current = null; deletePending.current = null;
    activity.resetSave(); setSaveError(""); setInspectError(""); setErrors({}); setNotice("");
    setAmount(""); setAccountId(""); setDate(localCalendarDate()); setText("");
    setPSource("new"); setPSelected(null); setPCandidates([]); setPTotal(0); setPOffset(0); setPLoading(false); setPError("");
    setCloseReason(""); setPaymentReview(null); setClosureReview(null);
    candidates.current++;
    historySequence.current++; setHistory(null); setHistoryOffset(0); setHistoryLoading(false); setHistoryError("");
  }
  function openCreate(direction: FinanceObligation["kind"]) {
    inspection.current++; setInspecting(false); resetDraft(); setEditing(null); setKind(direction); setName(""); setAlreadyPaid(""); setDueDate(""); setCounterparty(null); setNotes(""); setPanel("create");
  }
  async function openEdit(record: FinanceObligation) {
    const run = ++inspection.current;
    resetDraft(); populate(record); setPanel("definition"); setInspecting(true);
    void loadHistory(record.id, 0);
    try {
      const result = await fetch(`/api/finance/obligations/${record.id}`).then(financeJson<{ obligation: FinanceObligation }>);
      if (run === inspection.current) populate(result.obligation);
    } catch (error) { if (run === inspection.current) setInspectError(error instanceof Error ? error.message : "Could not inspect obligation."); }
    finally { if (run === inspection.current) setInspecting(false); }
  }
  async function openById(id: string) {
    const run = ++inspection.current;
    try {
      const result = await fetch(`/api/finance/obligations/${id}`).then(financeJson<{ obligation: FinanceObligation }>);
      if (run !== inspection.current) return false;
      await openEdit(result.obligation);
      return true;
    } catch (error) {
      if (run === inspection.current) setInspectError(error instanceof Error ? error.message : "Could not inspect obligation.");
      return false;
    }
  }
  function close() { inspection.current++; candidates.current++; historySequence.current++; setPanel(null); setEditing(null); pending.current = null; setInspecting(false); }

  async function loadCandidates(nextOffset: number) {
    if (!editing) return;
    const run = ++candidates.current;
    setPLoading(true); setPError("");
    const type = editing.kind === "debt" ? "expense" : "income";
    try {
      const result = await fetch(`/api/finance/activity?limit=25&offset=${nextOffset}&type=${type}&payment_matchable=true&include_details=true`).then(financeJson<ActivityPage>);
      if (run !== candidates.current) return;
      setPCandidates(result.transactions); setPTotal(result.total); setPOffset(nextOffset);
    } catch (error) { if (run === candidates.current) setPError(error instanceof Error ? error.message : "Could not load matching activity."); }
    finally { if (run === candidates.current) setPLoading(false); }
  }
  function choosePaymentSource(value: "new" | "existing") {
    setPSource(value); setErrors({});
    if (value === "new") setPSelected(null);
    else if (!pSelected) void loadCandidates(0);
  }
  function selectCandidate(record: FinanceTransaction) {
    setPSelected(record); setErrors({});
    setAmount(decimalPHPInput(record.amount_cents)); setAccountId(record.account_id); setDate(record.transaction_date);
  }
  function clearCandidate() { setPSelected(null); setErrors({}); void loadCandidates(0); }

  function validate(input: object, schema: typeof createObligationSchema | typeof updateObligationSchema | typeof postObligationMovementSchema) {
    const parsed = schema.safeParse({ ...input, request_id: "validation" });
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? "form")] = issue.message;
      setErrors(fields); return false;
    }
    setErrors({}); return true;
  }
  function validatePayment(input: object): object | null {
    const matched = pSelected;
    const parsed = postObligationPaymentSchema.safeParse({ ...input, request_id: "validation" });
    const fields: Record<string, string> = {};
    if (!parsed.success) for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? "form")] = issue.message;
    if (!fields.amount && Number((input as { amount: string }).amount) <= 0) fields.amount = "Use a positive PHP amount with at most two decimal places.";
    if (!fields.amount && editing) {
      try { if (decimalCents((input as { amount: string }).amount) > editing.outstanding_cents) fields.amount = `Cannot exceed the remaining ${formatPHP(editing.outstanding_cents)}.`; } catch { fields.amount = "Use an amount within the supported exact-cent range."; }
    }
    if (matched && !fields.amount && (input as { amount: string }).amount !== decimalPHPInput(matched.amount_cents)) fields.amount = "The amount must equal the selected activity exactly.";
    if (matched && !fields.account_id && (input as { account_id: string }).account_id !== matched.account_id) fields.account_id = "The account must be the one on the selected activity.";
    if (matched && !fields.transaction_date && (input as { transaction_date: string }).transaction_date !== matched.transaction_date) fields.transaction_date = "The date must be the one on the selected activity.";
    if (Object.keys(fields).length) { setErrors(fields); return null; }
    setErrors({}); return input;
  }
  // Reuse the account of the latest live cash movement so logging starts where the money last moved.
  function lastMovementAccount() {
    const id = history?.entries.find(entry => !entry.reverted && entry.cash_activity)?.cash_activity?.account_id;
    return id && activity.accounts.some(account => account.id === id && account.kind === "money" && !account.archived) ? id : "";
  }
  function startPayment() {
    if (!editing) return;
    activity.resetSave(); setSaveError(""); setErrors({}); setNotice("");
    setAmount(""); setAccountId(lastMovementAccount()); setDate(localCalendarDate()); setText("");
    setPSource("new"); setPSelected(null); setPaymentReview(null);
    setPanel("payment");
  }
  function startMovement() { activity.resetSave(); setSaveError(""); setErrors({}); setNotice(""); setAmount(""); setAccountId(lastMovementAccount()); setDate(localCalendarDate()); setText(""); setPanel("movement"); }
  async function payConfirmed(input: object): Promise<PostedObligationPayment | null> {
    if (saving.current || activity.busy || inspecting || inspectError || !editing) return null;
    const fingerprint = JSON.stringify({ path: "/api/finance/obligations/payments", input });
    if (paymentPending.current?.fingerprint !== fingerprint) paymentPending.current = { fingerprint, requestId: crypto.randomUUID() };
    saving.current = true; setBusy(true); setSaveError(""); setNotice("");
    try {
      const result = await fetch("/api/finance/obligations/payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, request_id: paymentPending.current.requestId }) }).then(financeJson<PostedObligationPayment>);
      paymentPending.current = null; setPaymentReview(null);
      populate(result.obligation); setPanel("definition");
      setAmount(""); setAccountId(""); setDate(localCalendarDate()); setText(""); setPSelected(null); setPSource("new");
      const balances = result.balances.map(balance => `${activity.accounts.find(account => account.id === balance.account_id)?.name ?? "Account"}: ${formatPHP(balance.balance_cents)}`).join("; ");
      setNotice(`Principal ${editing.kind === "debt" ? "payment" : "collection"} recorded. ${balances}. Remaining principal: ${formatPHP(result.obligation.outstanding_cents)}.${result.warnings.length ? ` Warnings: ${result.warnings.join("; ")}.` : ""} Corrections happen through Activity and restore remaining principal.`);
      notifyFinanceChanged();
      return result;
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not record the payment."); return null; }
    finally { saving.current = false; setBusy(false); }
  }
  async function pay(): Promise<PostedObligationPayment | null> {
    if (paymentShortfall) return null;
    if (saving.current || activity.busy || inspecting || inspectError || !editing) return null;
    if (pSource === "existing" && !pSelected) {
      setErrors({ cash_activity_id: "Select the existing cash activity to link, or choose a new cash transaction." });
      return null;
    }
    const input = { obligation_id: editing.id, obligation_version: editing.version, account_id: accountId, amount, transaction_date: date, text,
      ...(pSource === "existing" && pSelected ? { cash_activity_id: pSelected.id, cash_activity_version: pSelected.version } : {}) };
    const validated = validatePayment(input); if (!validated) return null;
    if (pSource === "existing" && pSelected) { setPaymentReview({ description: `Link ${formatPHP(pSelected.amount_cents)} from ${pSelected.account_name} on ${pSelected.transaction_date} as principal. Its cash effect stays as recorded; no second cash movement is posted. This amount is removed from income or spending reports, including its original category. Corrections later update cash and principal together through Activity.`, input: validated }); return null; }
    return payConfirmed(validated);
  }
  function startClose() {
    if (!editing) return;
    activity.resetSave(); setSaveError(""); setErrors({}); setNotice("");
    setAmount(decimalPHPInput(editing.outstanding_cents)); setCloseReason(""); setClosureReview(null);
    setPanel("closure");
  }
  function reviewClose() {
    if (!editing) return;
    const input = { version: editing.version, amount, reason: closeReason };
    const parsed = closeObligationSchema.safeParse({ ...input, request_id: "validation" });
    const fields: Record<string, string> = {};
    if (!parsed.success) for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? "form")] = issue.message;
    if (!fields.amount) {
      try {
        if (decimalCents(amount) !== editing.outstanding_cents) fields.amount = "The amount must equal the current remaining principal.";
      } catch { fields.amount = "Use an amount within the supported exact-cent range."; }
    }
    if (Object.keys(fields).length) { setErrors(fields); return; }
    setErrors({});
    setClosureReview({ description: `This writes off the remaining principal, ${formatPHP(editing.outstanding_cents)}. No cash movement, income or spending is recorded, and amounts already paid and written off stay distinct.`, input });
  }
  async function executeClose(input: object): Promise<FinanceObligation | null> {
    if (saving.current || activity.busy || inspecting || inspectError || !editing) return null;
    const fingerprint = JSON.stringify({ path: `/api/finance/obligations/${editing.id}/close`, input });
    if (closePending.current?.fingerprint !== fingerprint) closePending.current = { fingerprint, requestId: crypto.randomUUID() };
    saving.current = true; setBusy(true); setSaveError(""); setNotice("");
    try {
      const result = await fetch(`/api/finance/obligations/${editing.id}/close`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, request_id: closePending.current.requestId }) }).then(financeJson<{ obligation: FinanceObligation }>);
      closePending.current = null;
      populate(result.obligation); setPanel("definition");
      setClosureReview(null); setAmount(""); setCloseReason("");
      setNotice(`Remaining principal written off. No cash movement, income or spending was recorded. Paid and written-off amounts stay distinct. Remaining principal: ${formatPHP(result.obligation.outstanding_cents)}.`);
      notifyFinanceChanged();
      return result.obligation;
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not close the obligation."); return null; }
    finally { saving.current = false; setBusy(false); }
  }
  function changeHistoryOffset(next: number) {
    if (!editing) return;
    void loadHistory(editing.id, next);
  }
  const paymentShortfall = editing && panel === "payment" && editing.kind === "debt" && pSource === "new"
    ? financeBalanceShortfall({ accounts: activity.accounts, account_id: accountId, amount, subject: "payment" })
    : null;
  async function mutate(input: object) {
    if (saving.current || inspecting || inspectError) return null;
    const path = editing ? `/${editing.id}` : "", method = editing ? "PATCH" : "POST";
    const fingerprint = JSON.stringify({ path, method, input });
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, requestId: crypto.randomUUID() };
    saving.current = true; setBusy(true); setSaveError("");
    try {
      const result = await fetch(`/api/finance/obligations${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, request_id: pending.current.requestId }) }).then(financeJson<{ obligation: FinanceObligation }>);
      pending.current = null; populate(result.obligation); setPanel("definition");
      notifyFinanceChanged(); return result.obligation;
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not save obligation."); return null; }
    finally { saving.current = false; setBusy(false); }
  }
  async function saveCreate(another: boolean) {
    if (saving.current || activity.busy) return;
    const cents = (value: string) => { try { return decimalCents(value || "0"); } catch { return NaN; } };
    if (!(cents(amount) > 0)) { setErrors({ amount: "Use a positive PHP amount with at most two decimal places." }); return; }
    const details = { name, due_date: dueDate || null, counterparty_type: counterparty, notes };
    if (accountId) {
      const input = { type: kind === "debt" ? "borrowing" : "lending", ...details, account_id: accountId, amount, transaction_date: date, text };
      if (!validate(input, postObligationMovementSchema)) return;
      saving.current = true;
      try {
        const result = await activity.postObligation(input);
        if (!result) return;
        if (another) { openCreate(kind); setAccountId(accountId); setDate(date); }
        else { populate(result.obligation); setPanel("definition"); void loadHistory(result.obligation.id, 0); }
        setNotice(`Cash movement recorded. Outstanding principal: ${formatPHP(result.obligation.outstanding_cents)}.${another ? " Enter the next entry." : " Inspect corrections in Activity."}`);
        return true;
      } finally { saving.current = false; }
    }
    const paid = alreadyPaid.trim() || "0";
    if (!(cents(paid) >= 0 && cents(paid) <= cents(amount))) { setErrors({ already_paid: "Already paid must be an amount from zero up to the total." }); return; }
    const input = { kind, ...details, principal: amount, already_paid: paid };
    const created = validate(input, createObligationSchema) ? await mutate(input) : null;
    if (created) {
      if (another) openCreate(kind); else void loadHistory(created.id, 0);
      setNotice("Obligation saved. No cash moved."); return true;
    }
  }
  async function save(another = false) {
    if (panel === "create") return saveCreate(another);
    if (!editing) return;
    if (panel === "movement") {
      if (saving.current || activity.busy || inspecting || inspectError) return;
      const input = { type: kind === "debt" ? "borrowing" : "lending", obligation_id: editing.id, version: editing.version, account_id: accountId, amount, transaction_date: date, text };
      if (!validate(input, postObligationMovementSchema)) return;
      saving.current = true;
      try {
        const result = await activity.postObligation(input);
        if (result) {
          populate(result.obligation); setPanel("definition"); setAmount("");
          setNotice(`Cash movement recorded. Outstanding principal: ${formatPHP(result.obligation.outstanding_cents)}. Inspect corrections in Activity.`);
          return true;
        }
      } finally { saving.current = false; }
    } else {
      const input = { version: editing.version, name, due_date: dueDate || null, counterparty_type: counterparty, notes };
      if (validate(input, updateObligationSchema) && await mutate(input)) { setNotice("Obligation saved. No cash moved."); return true; }
    }
  }
  async function remove(): Promise<boolean> {
    if (saving.current || inspecting || inspectError || !editing) return false;
    const target = editing, input = { version: target.version };
    const fingerprint = JSON.stringify({ path: `/api/finance/obligations/${target.id}`, input });
    if (deletePending.current?.fingerprint !== fingerprint) deletePending.current = { fingerprint, requestId: crypto.randomUUID() };
    saving.current = true; setBusy(true); setSaveError("");
    try {
      await fetch(`/api/finance/obligations/${target.id}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, request_id: deletePending.current.requestId }) }).then(financeJson<{ deleted: true; id: string }>);
      deletePending.current = null;
      notifyFinanceChanged(); // before closing, so the open obligation's own reload is dropped instead of hitting a 404
      close();
      setNotice(`${target.name} was deleted permanently. No account balance changed.`);
      return true;
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not delete the obligation."); return false; }
    finally { saving.current = false; setBusy(false); }
  }
  async function archive() {
    if (!editing) return;
    if (await mutate({ version: editing.version, archived: !editing.archived })) setNotice("Archive state saved. Cash, paid and written-off amounts are retained.");
  }
  return { page, archived, overdue, offset, setOffset, setArchived: (v: boolean) => { setArchived(v); setOffset(0); }, setOverdue: (v: boolean) => { setOverdue(v); setOffset(0); }, loading, loadError, refresh,
    panel, setPanel, editing, inspecting, inspectError, openCreate, openEdit, openById, close, kind, setKind, name, setName, alreadyPaid, setAlreadyPaid, counterparty, setCounterparty, notes, setNotes, dueDate, setDueDate, amount, setAmount, accountId, setAccountId, date, setDate, text, setText,
    busy: busy || activity.busy, saveError: saveError || activity.saveError, notice, errors, save, archive, remove, startMovement,
    pSource, choosePaymentSource, pSelected, selectCandidate, clearCandidate, pCandidates, pTotal, pOffset, pLoading, pError, loadCandidates, startPayment, pay, payConfirmed, setPaymentReview, paymentReview, paymentShortfall,
    closeReason, setCloseReason, startClose, reviewClose, closureReview, setClosureReview, executeClose,
    history, historyOffset, historyLoading, historyError, changeHistoryOffset };
}
export type FinanceObligationsController = ReturnType<typeof useFinanceObligations>;
