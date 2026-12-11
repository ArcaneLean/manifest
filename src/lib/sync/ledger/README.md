# Manifest Ledger data

The owner's personal finances from the **Ledger** app of Manifest: accounts and their month-end
balances, the bank's monthly totals per category, expected income and expenses, and debts. Claude may
read it to answer questions ("what's my net worth?", "how did November compare to plan?", "when is
the loan paid off?") and edit it when asked (most often: entering a month's figures for the monthly
close). See the project's root `README.md` for how syncing works.

> This README is written by the Manifest app and overwritten on every app update. Don't edit it here.

**All amounts are integer cents (EUR), signed as the bank shows them**: income and balances positive,
expenses negative. €1.234,56 is `123456`; an expense of €45 is `-4500`. Months are `"YYYY-MM"`.

## Files

| File | What | Keyed by |
|---|---|---|
| `ledger/summary.json` | **Read this for numbers**: net worth, assets per account, debts owed and their next payment, the last 6 months' actual vs expected per line, and a 12-month forecast of available money | — (app only, regenerated on every sync) |
| `ledger/accounts.json` | Bank and savings accounts | `id` |
| `ledger/balances/YYYY.json` | One balance per account per month (the balance at the end of that month), split per year | `"<month>\|<accountId>"` |
| `ledger/lines.json` | Income/expense lines: the bank's categories, with rules for the expected amount | `id` |
| `ledger/actuals/YYYY.json` | One actual per line per month: the bank's total for that category that month, split per year | `"<month>\|<lineId>"` |
| `ledger/months.json` | Per month: the bank's own net total and whether the month is closed | `month` |
| `ledger/debts.json` | Debts (student debt, loans) with balance checks and actual payments | `id` |

Expected amounts, debt schedules, interest and the forecast are **derived** by the app and are only
in `summary.json`. Don't try to recompute them from the rules; read the summary. It reflects the
phone's last sync (`asOf`), so it won't include an edit you just made until the phone has synced.

### Records

```json
// accounts.json
{ "id": "…", "name": "ASN Betaal", "type": "checking", "available": true, "earmark": null, "archived": false, "order": 1, "createdAt": 1765400000000 }
// balances/2026.json
{ "key": "2026-11|<accountId>", "month": "2026-11", "accountId": "<accountId>", "amount": 152340, "checkedOn": "2026-12-01" }
// lines.json
{ "id": "…", "category": "Boodschappen", "source": null, "kind": "expense", "nature": "variable", "status": "estimate",
  "rules": [{ "id": "…", "amount": -45000, "every": 1, "from": "2026-01", "until": null }], "overrides": { "2026-12": -60000 },
  "note": null, "archived": false, "order": 7, "createdAt": 1765400000000 }
// actuals/2026.json
{ "key": "2026-11|<lineId>", "month": "2026-11", "lineId": "<lineId>", "amount": -43821 }
// months.json
{ "month": "2026-11", "bankNet": 12345, "closedAt": 1765400000000 }
```

- **Account**: `type` is `"checking"` (a payment account: the lines are booked from these),
  `"savings"` or `"other"`. `available` = counts as spendable money. `earmark` groups money for a
  purpose ("Vacation"). Archived accounts are kept for history.
- **Balance**: the account's balance at the **end** of `month`. An account without a balance for a
  month carries its latest earlier one forward. `checkedOn` is the date it was looked up.
  `unchecked: true` marks an assumed value that wasn't looked up.
- **Line**: one of the bank's categories, named 1:1 as the bank names it, with an optional `source` to
  split a category. `kind` is `"income"` or `"expense"`; `nature` `"fixed"` or `"variable"`; `status`
  of the expected amount `"fixed"`, `"estimate"`, `"buffer"` or `"dropped"`. The expected amount for a
  month is: 0 when dropped or archived; else `overrides[month]`; else (if a debt is linked to the line)
  the debt's scheduled payment; else the sum of the `rules` that apply (`amount` every `every` months
  (1, 2, 3, 4, 6 or 12) from `from`, until `until`).
- **Actual**: the bank's total for that line's category in that month (a refund on an expense line is
  a positive amount there). `unchecked: true` = assumed, not seen.
- **Month**: `bankNet` is the bank's own net for the month (optional cross-check), `closedAt` the
  timestamp (ms) it was closed in the app, or null.
- **Debt** (`debts.json`): `kind` `"duo"`, `"annuity"` or `"fixed"`, `rate` per year as a fraction
  (0.0046 = 0.46%), `firstPaymentMonth`, `lastPaymentMonth`, `checks` (balance at the start of a month,
  `{ "month", "balance" }`, positive cents owed), `payments` (`{ "YYYY-MM": cents actually paid }`),
  `lineId` (the line the bank books the payments on). The app computes the schedule from the latest
  check.

## What Claude does

- **Questions**: answer from `summary.json` first; use the raw files for history it doesn't cover
  (balances and actuals of older months). Say which month the figures are from, and when the latest
  balances are old (`assets.accounts[].needsCheck`) or assumed (`unchecked`).
- **Entering a month's figures** (when the owner gives them, e.g. from the bank app):
  - balances: one record per account in `balances/<year>.json`, key `"<month>|<accountId>"`,
    `checkedOn` = today;
  - category totals: one record per line in `actuals/<year>.json`, key `"<month>|<lineId>"`. Match the
    bank's category names to `lines.json` (`category` / `source`). **Don't create a new line** unless
    the owner confirms the category is new;
  - the bank's net, when given: `months.json`, `bankNet`.
  A year file that doesn't exist yet is created (`create` action) as an object of those records.
- **Closing a month** (`closedAt`) only when the owner says so: the app's close is where they review
  the reconciliation.
- **Plan changes** when asked: edit a line's `rules` or `overrides` (new rule ids: a UUID v4), or a
  debt's `checks`/`payments`. New accounts, lines and debts get a UUID v4 `id`, `createdAt` = now (ms)
  and `order` after the last one.
- Commit with a message that says what changed: `ledger: November balances and category totals`.

### Never

- Edit `summary.json` or this README, or change ids or keys.
- Delete history (balances, actuals, months, checks, payments) unless the owner asks for exactly that.
- Write amounts as euros or decimals: always whole cents.
- Guess figures. If a balance or a category total isn't known, leave it out (or ask).
