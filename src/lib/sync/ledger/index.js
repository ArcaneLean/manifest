// The Ledger domain of the GitLab sync — see ARCHITECTURE.md §6.2. Balances
// and actuals (one per account / line per month) are split per year so the
// files stay small; everything else is one file each.
import { defineDomain, ISO_DATE, MONTH, keyedObject } from "../files.js";
import { LINE_STATUSES, RULE_EVERY } from "../../ledger/plan.js";
import { DEBT_KINDS } from "../../ledger/debt.js";
import { buildLedgerSummary } from "./summary.js";
import README from "./README.md?raw";

const isText = (v) => typeof v === "string" && v.trim() !== "";
const optional = (v, ok) => v == null || ok(v);
const isMonth = (v) => typeof v === "string" && MONTH.test(v);
const isCents = Number.isInteger;
const oneOf = (list) => (v) => list.includes(v);

function centsByMonth(obj, name) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return `${name} must be an object of "YYYY-MM": cents`;
  for (const [m, v] of Object.entries(obj)) {
    if (!isMonth(m)) return `${name}: "${m}" is not a "YYYY-MM" month`;
    if (!isCents(v)) return `${name}.${m} must be whole cents`;
  }
  return null;
}

export function validateAccount(a, key) {
  return (
    keyedObject(a, key, "id") ||
    (!isText(a.name) && "name must be non-empty text") ||
    (!oneOf(["checking", "savings", "other"])(a.type) && 'type must be "checking", "savings" or "other"') ||
    (typeof a.available !== "boolean" && "available must be true or false") ||
    (!optional(a.earmark, (v) => typeof v === "string") && "earmark must be text or null") ||
    (!optional(a.order, Number.isFinite) && "order must be a number") ||
    null
  );
}

// Balances and actuals: keyed `${month}|${id}`, one per account/line per month.
function monthlyAmount(idField) {
  return (r, key) =>
    keyedObject(r, key, "key") ||
    (!isMonth(r.month) && 'month must be "YYYY-MM"') ||
    (!isText(r[idField]) && `${idField} must be an id`) ||
    (r.key !== `${r.month}|${r[idField]}` && `key must be "<month>|<${idField}>"`) ||
    (!isCents(r.amount) && "amount must be whole cents") ||
    (!optional(r.unchecked, (v) => typeof v === "boolean") && "unchecked must be true or false") ||
    null;
}
export const validateBalance = (r, key) => monthlyAmount("accountId")(r, key) || (!optional(r.checkedOn, (v) => ISO_DATE.test(v)) && 'checkedOn must be "YYYY-MM-DD"') || null;
export const validateActual = monthlyAmount("lineId");

export function validateLine(l, key) {
  const e =
    keyedObject(l, key, "id") ||
    (!isText(l.category) && "category must be non-empty text") ||
    (!optional(l.source, (v) => typeof v === "string") && "source must be text or null") ||
    (!oneOf(["income", "expense"])(l.kind) && 'kind must be "income" or "expense"') ||
    (!optional(l.nature, oneOf(["fixed", "variable"])) && 'nature must be "fixed" or "variable"') ||
    (!optional(l.status, oneOf(LINE_STATUSES)) && `status must be one of ${LINE_STATUSES.join(", ")}`) ||
    (!optional(l.rules, Array.isArray) && "rules must be a list") ||
    (l.overrides != null && centsByMonth(l.overrides, "overrides"));
  if (e) return e;
  for (const [i, r] of (l.rules || []).entries()) {
    const at = `rule ${i + 1}`;
    if (!r || typeof r !== "object") return `${at}: not an object`;
    if (!isCents(r.amount)) return `${at}: amount must be whole cents`;
    if (!RULE_EVERY.includes(r.every)) return `${at}: every must be one of ${RULE_EVERY.join(", ")}`;
    if (!isMonth(r.from)) return `${at}: from must be "YYYY-MM"`;
    if (!optional(r.until, isMonth)) return `${at}: until must be "YYYY-MM" or null`;
  }
  return null;
}

export const validateMonth = (m, key) =>
  keyedObject(m, key, "month") ||
  (!isMonth(m.month) && 'month must be "YYYY-MM"') ||
  (!optional(m.bankNet, isCents) && "bankNet must be whole cents or null") ||
  (!optional(m.closedAt, Number.isFinite) && "closedAt must be a timestamp (ms) or null") ||
  null;

export function validateDebt(d, key) {
  const e =
    keyedObject(d, key, "id") ||
    (!isText(d.name) && "name must be non-empty text") ||
    (!DEBT_KINDS.includes(d.kind) && `kind must be one of ${DEBT_KINDS.join(", ")}`) ||
    (!Number.isFinite(d.rate) && "rate must be a number (0.0046 = 0.46%/year)") ||
    (!optional(d.firstPaymentMonth, isMonth) && 'firstPaymentMonth must be "YYYY-MM"') ||
    (!optional(d.lastPaymentMonth, isMonth) && 'lastPaymentMonth must be "YYYY-MM" or null') ||
    (!optional(d.graceInterest, oneOf(["compound", "simple"])) && 'graceInterest must be "compound" or "simple"') ||
    (!optional(d.lineId, (v) => typeof v === "string") && "lineId must be a line id or null") ||
    (!Array.isArray(d.checks) && "checks must be a list") ||
    (d.payments != null && centsByMonth(d.payments, "payments"));
  if (e) return e;
  for (const [i, c] of d.checks.entries()) {
    if (!c || !isMonth(c.month) || !isCents(c.balance)) return `check ${i + 1}: needs month "YYYY-MM" and balance in whole cents`;
  }
  for (const f of ["assessmentIncome", "exemptIncome", "fixedPayment"]) if (!optional(d[f], isCents)) return `${f} must be whole cents or null`;
  return null;
}

const VALIDATORS = {
  finAccounts: validateAccount,
  finBalances: validateBalance,
  finLines: validateLine,
  finActuals: validateActual,
  finMonths: validateMonth,
  finDebts: validateDebt,
};

const byYear = (r) => String(r.month).slice(0, 4);

export const ledgerDomain = defineDomain({
  id: "ledger",
  label: "Ledger",
  dir: "ledger",
  stores: {
    finAccounts: { key: "id", file: "accounts.json" },
    finLines: { key: "id", file: "lines.json" },
    finDebts: { key: "id", file: "debts.json" },
    finMonths: { key: "month", file: "months.json" },
    finBalances: { key: "key", folder: "balances", part: byYear, partPattern: "\\d{4}" },
    finActuals: { key: "key", folder: "actuals", part: byYear, partPattern: "\\d{4}" },
  },
  validatorFor: (store) => VALIDATORS[store],
  buildSummary: buildLedgerSummary,
  readme: README,
  recordLabel(store, key, record) {
    if (store === "finAccounts") return `account ${record?.name || key}`;
    if (store === "finLines") return `line ${record ? (record.source ? `${record.category} · ${record.source}` : record.category) : key}`;
    if (store === "finDebts") return `debt ${record?.name || key}`;
    if (store === "finMonths") return `month ${key}`;
    if (store === "finBalances") return `balance ${key.split("|")[0]}`;
    return `actual ${key.split("|")[0]}`;
  },
});
