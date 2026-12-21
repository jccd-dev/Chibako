import { PlanPanel } from "../../src/features/finance/components/FinancePlans";
import type { FinancePlan } from "../../src/features/finance/planning-types";
import { FinanceSchedulePaymentRow } from "../../src/features/finance/components/FinanceSchedulePayments";
import { useFinancePlanEntry } from "../../src/features/finance/use-finance-plan-entry";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import { FinancePlanningItems, FinancePlanningList } from "../../src/features/finance/components/FinancePlanningList";
import type { FinancePlanningListController } from "../../src/features/finance/use-finance-planning-list";
import type { PlanningItem } from "../../src/features/finance/planning-list-types";
import { FinancePlanningForm } from "../../src/features/finance/components/FinancePlanningForm";
import { useFinanceActivity } from "../../src/features/finance/use-finance-activity";
import { useFinancePlanning } from "../../src/features/finance/use-finance-planning";
import { useFinanceRecurrence } from "../../src/features/finance/use-finance-recurrence";
import { FinancePlanCategories } from "../../src/features/finance/components/FinancePlanCategories";
import type { FinanceSchedule } from "../../src/features/finance/recurrence-types";

const item: PlanningItem = {
  kind: "schedule", id: "subscription", title: "TEST subscription", type: "expense", amount_cents: 112200,
  account_name: "TEST account", handling: "manual", interval_count: 1, interval_unit: "month", paused: false,
  next_due_date: "2026-10-01", pending_count: 4, overdue_count: 3, due_today_count: 0, manual_due_count: 3,
  first_pending_id: "payment-one", automatic_error: null, status: "overdue",
};
const list: FinancePlanningListController = {
  filter: "all", changeFilter: () => undefined, offset: 0, setOffset: () => undefined,
  page: { items: [item, { ...item, kind: "one-time", id: "once", title: "TEST one-time", interval_count: null, interval_unit: null, status: "recorded", next_due_date: null, pending_count: 0, overdue_count: 0, manual_due_count: 0 }], total: 2, limit: 25, offset: 0 },
  error: undefined, loading: false, refresh: () => undefined,
};

test("the Plans section starts collapsed with a status line and keeps Add plan reachable", () => {
  const html = renderToStaticMarkup(createElement(FinancePlanningList, { list, busy: false, onAdd: () => undefined, onOpen: () => undefined }));
  assert.match(html, /aria-label="Plans"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /2 plans · 1 need attention/);
  assert.match(html, />Add plan</);
  assert.doesNotMatch(html, />TEST subscription</);
});

test("one Plans list shows each schedule once with overdue counts, one-offs and contextual review", () => {
  const html = renderToStaticMarkup(createElement(FinancePlanningItems, { list, busy: false, asOf: "2026-12-21", onAdd: () => undefined, onOpen: () => undefined }));
  assert.equal((html.match(/>TEST subscription</g) ?? []).length, 1);
  assert.match(html, /3 payments overdue/);
  assert.match(html, /Review 3 due payments/);
  assert.match(html, /One-time/);
  assert.match(html, /Recorded/);
  assert.match(html, /Needs attention/);
  assert.match(html, /aria-label="Overdue plans"/);
  assert.match(html, /aria-label="Ended and recorded plans"/);
  assert.doesNotMatch(html, /aria-label="Income plans"/);
  assert.match(html, /−PHP 1,122\.00/);
  assert.doesNotMatch(html, /Planned activity and occurrences|Schedule status|Plan status|Refresh due occurrences/);
});

test("Plans groups active rows by overdue month, this month, future months, paused and ended", () => {
  const base: PlanningItem = { ...item, overdue_count: 0, due_today_count: 0, manual_due_count: 0, pending_count: 0, status: "upcoming" };
  const items: PlanningItem[] = [
    { ...base, id: "prior-overdue", title: "Prior month bill", next_due_date: "2026-11-28", status: "overdue", overdue_count: 1, manual_due_count: 1 },
    { ...base, id: "this-month-late", title: "Early Dec bill", next_due_date: "2026-12-05", status: "overdue", overdue_count: 1, manual_due_count: 1 },
    { ...base, id: "this-month-upcoming", title: "Late Dec salary", type: "income", next_due_date: "2026-12-28", status: "upcoming" },
    { ...base, id: "next-month", title: "Jan internet", next_due_date: "2027-01-15", status: "upcoming" },
    { ...base, id: "paused-overdue", title: "Paused gym", paused: true, next_due_date: "2026-11-01", status: "paused", overdue_count: 2, manual_due_count: 2 },
    { ...base, id: "paused-clean", title: "Paused streaming", paused: true, next_due_date: null, status: "paused" },
    { ...base, kind: "one-time", id: "ended", title: "Done one-time", interval_count: null, interval_unit: null, next_due_date: null, status: "recorded" },
  ];
  const html = renderToStaticMarkup(createElement(FinancePlanningItems, {
    list: { ...list, page: { items, total: items.length, limit: 25, offset: 0 } },
    busy: false, asOf: "2026-12-21", onAdd: () => undefined, onOpen: () => undefined,
  }));
  const overduePos = html.indexOf('aria-label="Overdue plans"');
  const decPos = html.indexOf('aria-label="December 2026 · This month plans"');
  const janPos = html.indexOf('aria-label="January 2027 plans"');
  const pausedPos = html.indexOf('aria-label="Paused plans"');
  const endedPos = html.indexOf('aria-label="Ended and recorded plans"');
  assert.ok(overduePos >= 0 && overduePos < decPos && decPos < janPos && janPos < pausedPos && pausedPos < endedPos);
  assert.ok(html.indexOf("Prior month bill") > overduePos && html.indexOf("Prior month bill") < decPos);
  assert.ok(html.indexOf("Early Dec bill") > decPos && html.indexOf("Early Dec bill") < janPos);
  assert.ok(html.indexOf("Late Dec salary") > decPos && html.indexOf("Late Dec salary") < janPos);
  assert.ok(html.indexOf("Jan internet") > janPos && html.indexOf("Jan internet") < pausedPos);
  assert.match(html, /bg-warning/);
  assert.match(html, /bg-warning\/15 text-warning/);
  assert.match(html, /dark:bg-warning\/15/);
  assert.match(html, /aria-label="Paused plans"[^>]*border-t/);
  assert.match(html, /2 overdue payments still need review/);
  assert.doesNotMatch(html, /Next due November 1, 2026/);
  assert.match(html, /\+PHP 1,122\.00/);
});

test("a filtered empty state lets people find other plans without showing a duplicate queue", () => {
  const html = renderToStaticMarkup(createElement(FinancePlanningItems, { list: { ...list, filter: "attention", page: { items: [], total: 0, limit: 25, offset: 0 } }, busy: false, onAdd: () => undefined, onOpen: () => undefined }));
  assert.match(html, /No matching plans/);
  assert.match(html, /Choose another filter/);
  assert.doesNotMatch(html, /No pending plans/);
});

function CreationForm() {
  const activity = useFinanceActivity();
  const planning = useFinancePlanning();
  const recurrence = useFinanceRecurrence(planning);
  return createElement(FinancePlanningForm, {
    activity, planning, recurrence, schedule: null, occurrence: null, initialRecurring: true,
    reminders: { obligations: [], loading: false, error: "", reload: () => undefined, hasMore: false, loadMore: () => undefined },
    onClose: () => undefined, onRefresh: () => undefined, onBusyChange: () => undefined,
  });
}

test("new plan form starts recurring, monthly and manual while keeping the one-time toggle", () => {
  const html = renderToStaticMarkup(createElement(CreationForm));
  assert.match(html, /role="switch"[^>]*aria-checked="true"/);
  assert.match(html, /aria-pressed="true"[^>]*>Monthly</);
  assert.match(html, /aria-pressed="true"[^>]*>Manual mark</);
  assert.match(html, /Set as recurring expense/);
  assert.doesNotMatch(html, /Auto deduct<[^]*aria-checked="true"/);
});

const schedule: FinanceSchedule = {
  id: "TEST schedule", type: "expense", account_id: "TEST account", account_name: "TEST account", currency: "PHP",
  amount_cents: 112200, category_id: null, subcategory_id: null, category_name: null, obligation_id: null,
  interval_count: 1, interval_unit: "month", start_date: "2026-10-21", end_date: null, paused: false,
  handling: "manual", max_occurrences: null, total_limit_cents: null, logged_time: "09:00", timezone: "UTC",
  automatic_error: null, version: 1, next_due_date: "2026-11-21", text: "TEST internet plan",
};

function ScheduleForm({ plan }: { plan: FinanceSchedule }) {
  const activity = useFinanceActivity();
  const planning = useFinancePlanning();
  const recurrence = useFinanceRecurrence(planning);
  return createElement(FinancePlanningForm, {
    activity, planning, recurrence, schedule: plan, occurrence: null, editSchedule: true, initialRecurring: true,
    reminders: { obligations: [], loading: false, error: "", reload: () => undefined, hasMore: false, loadMore: () => undefined },
    onClose: () => undefined, onRefresh: () => undefined, onBusyChange: () => undefined,
  });
}

test("an edited plan keeps its name in the plan name field, asked before the amount", () => {
  const html = renderToStaticMarkup(createElement(ScheduleForm, { plan: schedule }));
  assert.match(html, /<label[^>]*for="schedule-text"[^>]*>Plan name \(optional\)<\/label>/);
  assert.match(html, /placeholder="e\.g\. Monthly internet bill"/);
  assert.match(html, /value="TEST internet plan"/);
  assert.match(html, /maxLength="2000"/);
  assert.ok(html.indexOf("schedule-text") < html.indexOf("schedule-amount"), "the plan name should be asked before the amount");
  assert.doesNotMatch(html, /Note \(optional\)/);
});

test("an income plan suggests an income plan name", () => {
  const html = renderToStaticMarkup(createElement(ScheduleForm, { plan: { ...schedule, type: "income" } }));
  assert.match(html, /placeholder="e\.g\. Monthly salary"/);
});

function UncategorizedCategoryPicker() {
  const activity = useFinanceActivity();
  return createElement(FinancePlanCategories, { activity, type: "expense", value: "", onChange: () => undefined, disabled: false, id: "test-category" });
}

test("uncategorized remains the selected category when no classifications exist", () => {
  const html = renderToStaticMarkup(createElement(UncategorizedCategoryPicker));
  assert.match(html, /<button(?=[^>]*aria-pressed="true")[^>]*>Uncategorized<\/button>/);
  assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
});


const payment: FinancePlan = {
  id: "TEST payment", type: "expense", account_id: "TEST account", account_name: "TEST account", currency: "PHP", amount_cents: 1000,
  due_date: "2027-01-15", category_id: null, subcategory_id: null, category_name: null, obligation_id: null,
  logged_time: "00:00", timezone: "UTC", handling: "manual", schedule_id: "TEST schedule", occurrence_date: "2027-01-15",
  status: "pending", transaction_id: null, version: 1, recorded_amount_cents: null, recorded_date: null, recorded_account_id: null, recorded_account_name: null,
};

function PaymentEntry({ plan, startWithPost = false }: { plan: FinancePlan; startWithPost?: boolean }) {
  const activity = useFinanceActivity();
  const planning = useFinancePlanning();
  const entry = useFinancePlanEntry(plan, activity, planning, null, () => undefined, { startWithPost });
  return createElement("span", null, entry.mode);
}

test("upcoming manual and automatic payments expose logging, and Confirm opens the confirmation dialog directly", () => {
  for (const handling of ["manual", "automatic"] as const) {
    const plan = { ...payment, handling };
    const html = renderToStaticMarkup(createElement(FinanceSchedulePaymentRow, { plan, today: "2026-10-15", busy: false, onReview: () => undefined }));
    assert.match(html, /Upcoming/);
    assert.match(html, /aria-label="Confirm payment due January 15, 2027"/);
    assert.match(html, />Confirm</);
    assert.equal(renderToStaticMarkup(createElement(PaymentEntry, { plan })), "<span>review</span>");
    assert.equal(renderToStaticMarkup(createElement(PaymentEntry, { plan, startWithPost: true })), "<span>post</span>");
  }
  const html = renderToStaticMarkup(createElement(FinanceSchedulePaymentRow, { plan: { ...payment, type: "income" }, today: "2026-10-15", busy: false, onReview: () => undefined }));
  assert.match(html, />Confirm income</);
});

test("recorded and skipped payments have no logging action", () => {
  for (const status of ["satisfied", "cancelled"] as const) {
    const plan = { ...payment, status };
    const html = renderToStaticMarkup(createElement(FinanceSchedulePaymentRow, { plan, today: "2026-10-15", busy: false, onReview: () => undefined }));
    assert.doesNotMatch(html, />Confirm(?: income)?</);
    assert.equal(renderToStaticMarkup(createElement(PaymentEntry, { plan })), "<span>edit</span>");
  }
});


function InlinePayment({ plan, inline = true }: { plan: FinancePlan | null; inline?: boolean }) {
  const activity = useFinanceActivity();
  const planning = useFinancePlanning();
  return createElement(PlanPanel, {
    plan, activity, planning, inline,
    reminders: { obligations: [], loading: false, error: "", reload: () => undefined, hasMore: false, loadMore: () => undefined },
    onClose: () => undefined, onFuture: () => undefined, onRefresh: () => undefined,
  });
}

test("the one-time plan editor labels its name field consistently", () => {
  const html = renderToStaticMarkup(createElement(InlinePayment, { plan: null }));
  assert.match(html, /<label[^>]*for="plan-text"[^>]*>Plan name \(optional\)<\/label>/);
  assert.doesNotMatch(html, /Note \(optional\)/);
});

test("a payment shows its summary and actions, and keeps logging and matching out of the drawer", () => {
  for (const handling of ["manual", "automatic"] as const) {
    const html = renderToStaticMarkup(createElement(InlinePayment, { plan: { ...payment, handling }, inline: false }));
    assert.match(html, /aria-label="Plan summary"/);
    assert.match(html, />Log payment</);
    assert.match(html, />Match activity</);
    assert.match(html, />Skip occurrence</);
    assert.match(html, />Edit occurrence</);
    assert.doesNotMatch(html, /Date paid|Confirm payment|id="plan-amount"|Choose one transaction|role="dialog"/);
    // In a schedule drawer the payment opens as its own modal (a portal), so nothing renders inside the drawer itself.
    assert.equal(renderToStaticMarkup(createElement(InlinePayment, { plan: { ...payment, handling } })), "");
  }
});

test("a payment recorded at a different amount shows the recorded amount and the planned one", () => {
  const html = renderToStaticMarkup(createElement(FinanceSchedulePaymentRow, { plan: { ...payment, status: "satisfied", transaction_id: "TEST tx", recorded_amount_cents: 1250 }, today: "2026-10-15", busy: false, onReview: () => undefined }));
  assert.match(html, /12\.50/);
  assert.match(html, /Planned [^<]*10\.00/);
});

test("a recorded payment shows its paid date, and its account only when it differs from the plan's", () => {
  const row = (extra: Partial<FinancePlan>) => renderToStaticMarkup(createElement(FinanceSchedulePaymentRow, { plan: { ...payment, status: "satisfied", transaction_id: "TEST tx", recorded_amount_cents: 1000, ...extra }, today: "2027-02-01", busy: false, onReview: () => undefined }));
  const late = row({ recorded_date: "2027-01-16", recorded_account_id: "TEST card", recorded_account_name: "TEST card" });
  assert.match(late, /January 15, 2027/);
  assert.match(late, /Recorded Jan 16 · TEST card · Manual/);
  assert.match(row({ recorded_date: "2027-01-15", recorded_account_id: "TEST account", recorded_account_name: "TEST account" }), /Recorded on due date · Manual/);
  assert.match(row({ recorded_date: "2027-01-15", recorded_account_id: "TEST other", recorded_account_name: "TEST account" }), /Recorded on due date · TEST account · Manual/);
});
