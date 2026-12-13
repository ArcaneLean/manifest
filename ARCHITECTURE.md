# Personal Productivity PWA — Architecture

Status: pre-build reference doc, written after prototyping 8 views as standalone React artifacts.
Purpose: single source of truth to hand to Claude Code when scaffolding the real project.

## 1. Goals & constraints

- Android-first. Desktop (Fedora personal laptop, Windows work laptop) is a nice-to-have that
  falls out for free by being a PWA rather than a native app.
- Local-first for personal data: the personal apps must be fully usable offline. IndexedDB is
  the source of truth on-device, not a cache in front of a server.
- Hours, Task manager and Ledger are the exception: their single source of truth is a private
  **gitlab.com project** (one folder per app) that the phone syncs with and Claude reads and
  writes through the GitLab connector (Hours: the end-of-day timeline; tasks and ledger:
  questions and edits on request) — see §6.2 "GitLab sync". The phone keeps a local copy, so
  they still work offline. (The earlier Cloudflare Worker + D1 plan is superseded.)
- FOSS/self-hosted orientation — avoid vendor lock-in where reasonable.
- No home-screen widgets: confirmed PWAs can't do this on Android or iOS today. A native
  companion widget is a separate, later decision if ever wanted — not part of this build.
- No local/OS calendar read access: there's no Web Calendar API (the W3C proposal was
  discontinued) — reading the device's native calendar (as TickTick does) requires a native
  shell (e.g. Capacitor + a calendar plugin), which is out of scope for a PWA. Skipped for now;
  see §7.

## 2. Stack decisions

| Layer | Choice | Why |
|---|---|---|
| UI | React, installable PWA | single codebase, works on Android + any desktop browser |
| Local storage | IndexedDB | source of truth, offline-first, survives reload |
| Hosting | GitHub Pages, auto-deployed from `main` by GitHub Actions, plus a preview of every open PR at `preview/pr-<n>/` (§7, "PR previews") | no hosting move: the GitLab sync (§6.2) needs no server of its own |
| Android app | A tiny WebView wrapper (`android/`) that loads the live Pages site and can't go anywhere else (§7, "Android wrapper") | an installed PWA needs a browser on the phone, and the point is not to have one. Loading the live site keeps updates going through Pages |
| Hours / Task manager / Ledger backend | A private gitlab.com project of JSON files (`hours/`, `tasks/`, `ledger/`), synced from the PWA over the GitLab REST API; Claude uses the GitLab connector (§6.2 "GitLab sync") | no server to run, history = audit log + undo, the work laptop's Claude already reaches gitlab.com. Replaces the Cloudflare Worker + D1 plan |
| Updates | Service worker, checked on load, on returning to the foreground and hourly | detects new deployed assets, prompts refresh — no separate release/versioning step needed. The foreground/hourly check (`UpdatePrompt.jsx`) is because an installed app on Android can stay alive for days without a navigation |
| Tests / CI | Vitest (+ `fake-indexeddb` for DB migration tests); `ci.yml` runs `npm test` + build on every PR, `deploy.yml` runs `npm test` before deploying | a failing test blocks the deploy — added with Hours 2.0, whose bank math and data migration are the riskiest code in the app |
| Sync/backup (personal) | Manual whole-dataset JSON export / restore — as a file or via the clipboard (§7, "Drive backup" → "Restore + export") | ~~per-device snapshot pushed to Google Drive~~ — archived along with Google Calendar sync: unused, and Google sign-in doesn't work in the Android wrapper's WebView anyway |
| Conflict handling | Other personal data: N/A — deliberately not sync. Hours, Task manager, Ledger: three-way merge per record, the project wins (§6.2) | personal data: each device only ever writes its own file, restore is a manual replace, never a merge |

## 3. Visual language ("Terminal Log" theme)

Established during prototyping, should be pulled into a shared theme/token file rather than
copy-pasted per component as it is now in the prototypes.

- Palette: near-black warm background `#0d0d0c`, amber phosphor accent `#ffb000`, sage
  `#7c9070` (completion/success), muted amber `#8a6a2a` (secondary priority), dim warm gray
  `#6b6459` (secondary text), all on IBM Plex Mono.
- Signature motifs, reused across views for consistency:
  - `[ ]` / `[×]` bracket checkboxes for tasks.
  - `[042]` zero-padded counter badges for "days until" (countdowns, recurring templates).
  - Colored left-edge stripe = priority quadrant color (tasks, templates).
  - Small pill chips (colored border + tinted background) = tags — deliberately a **separate
    color family** (steel blue, lavender, dusty rose, teal, ochre, periwinkle, terracotta,
    moss green) from the priority colors, so the two coding systems never visually collide.
  - `$ ran 'x' → +1 task · 14:02` style log lines for ephemeral confirmation feedback.

## 4. Data model

These are the shapes used across prototypes. Each prototype currently redefines them locally;
in the real build they belong in one shared module.

```ts
interface Task {
  id: string;
  text: string;
  done: boolean;
  urgent: boolean;
  important: boolean;      // urgent+important -> quadrant, see below
  startDate?: string | null; // ISO yyyy-mm-dd — task isn't active/shown by default before this
  dueDate?: string | null;   // ISO yyyy-mm-dd — should be done by this date, ideally before
  tags: string[];            // Tag ids
  templateId: string | null; // set when this is a recurring template's current "anchor"
                              // occurrence — see §7 "Recurring templates on the Calendar"
  createdAt: number;
  completedAt: number | null; // set when `done` flips true, cleared when un-done;
                               // drives the 30-day auto-purge of completed tasks
  estimatedMinutes?: number | null; // single estimate, set from TaskEditModal
  // Planning fields, written by Claude while planning days with the owner (planner/README.md in
  // the data project, §6.2). No UI: the app only keeps them (updateTask spreads the record) and
  // the sync validator checks their shape.
  estimate?: { min: number; max: number } | null; // whole minutes, min <= max; wins over estimatedMinutes
  after?: string[] | null;                         // task ids to do first
  when?: "morning" | "day" | "evening" | null;     // when it can only or best be done
}

interface Tag {
  id: string;
  name: string;
  color: string;             // hex, from curated 8-color palette
}

interface Template {
  id: string;
  text: string;
  urgent: boolean;
  important: boolean;
  tags: string[];
  recurring: null
    | { type: "daily"; dateField?: DateField }
    | { type: "weekly"; days: number[]; dateField?: DateField }   // 0=Mon..6=Sun
    | { type: "monthly"; day: number; dateField?: DateField };    // day-of-month, clamped to month length
}

// Which field(s) an instantiated occurrence's date goes on. Absent (legacy
// templates saved before this setting existed) behaves as "due".
type DateField = "due" | "start" | "both";

interface Countdown {
  id: string;
  label: string;
  date: string;               // ISO original date (birthday, anniversary, etc.)
  // recurrence is implicitly yearly; next occurrence + "turns N" computed at render time
}

interface WorkDay {               // `worklog` store, keyed by date — Hours 2.0 (§7)
  date: string;                   // ISO, one entry per day
  officeIn?: string | null;       // "HH:MM" office arrival — separate from logging
  officeOut?: string | null;      // "HH:MM" office departure
  officeLunch?: boolean;          // deduct the 30m office lunch (default on when officeIn set)
  dayOff?: "leave" | null;
  gapCodeId?: string;             // this day's unlogged gap goes to this code (§7 "Hours 2.0" → earned)
  note?: string;                  // free-text day note (§7 "Hours notes"); never read by the math
  segments: WorkSegment[];        // sequential, non-overlapping
}

interface WorkSegment {
  start: string;                  // "HH:MM"
  end: string | null;             // null while this segment is open (in progress)
  codeId: string | null;          // BookingCode id; null = break (unless `unassigned`)
  unassigned?: true;              // work with no code yet — paid, put on a code later (§7 "Hours notes")
  taskId?: string;                // WorkTask id, set when started from Work tasks (§7)
  note?: string;                  // free-text segment note (§7 "Hours notes"); never read by the math
}

interface Project {
  id: string;
  name: string;
  color: string;              // hex, from the same curated 8-color palette as Tag
}

interface BookingCode {        // `bookingcodes` store
  id: string;
  projectId: string;
  name: string;                // "billable", "unbillable", "internal", "default"
  code?: string;               // the employer system's code, for reference
  archived?: boolean;          // used codes are archived, never deleted
  labels?: { label: string; name?: string; maxWeekMin?: number }[]; // employer labels booked on this code, e.g. 320 (§6.2 "Hours with Claude")
}

interface WeekBooking {        // `bookings` store, keyed by weekStart (Monday ISO)
  weekStart: string;
  lines: { date: string; codeId: string; minutes: number; label?: string; note?: string }[]; // quarter hours (older bookings: whole minutes), 8h/workday
  gapMode: { kind: "proportional" } | { kind: "single"; codeId: string };
  earned: Record<string, number>; // codeId -> minutes, snapshot at confirm time
  confirmedAt: number;
  bankAfter?: Record<string, number>; // bank per code after this week (bookings by the calculator)
  by?: string;                 // "claude"
}

interface HoursSettings {      // `hoursSettings` store, single row id "settings"
  bookableWeekMin: number;     // 2400 (40h)
  lunchMin: number;            // 30
  gapMode: WeekBooking["gapMode"]; // last used, default for the next booking
  opening: { weekStart: string; perCode: Record<string, number> } | null;
}
```

```ts
interface WorkProject {        // `workProjects` store — Work tasks (§7), NOT Hours' `projects`
  id: string;
  name: string;                // "MDS"
  color: string;               // same curated 8-color palette as Tag
  codeId?: string | null;      // optional link to a Hours BookingCode ("Blenddata · internal")
  status: "active" | "on-hold" | "done";
  archived?: boolean;
  createdAt: number;
}

interface WorkTask {           // `workTasks` store
  id: string;
  projectId: string | null;    // null = inbox
  title: string;
  notes?: string;
  status: "todo" | "doing" | "waiting" | "done" | "dropped";
  waitingOn?: string | null;   // who/what, only while status = "waiting"
  priority: "high" | "medium" | "low";
  effortMin?: number | null;   // estimate, multiple of 30
  startDate?: string | null;   // same meaning as Task.startDate
  dueDate?: string | null;
  hardDeadline?: boolean;      // fixed external deadline vs soft target
  checklist?: { id: string; text: string; done: boolean }[];
  link?: string | null;        // ticket/PR/doc URL
  tags: string[];              // WorkTag ids (`workTags` store, same shape as Tag)
  createdAt: number;
  statusChangedAt: number;
  completedAt: number | null;  // set on "done"; never auto-purged
}
```

```ts
// Ledger (§7) — every amount is integer cents, signed as the bank shows it.
interface FinAccount {         // `finAccounts`
  id: string;
  name: string;                // "ASN Betaal"
  type: "checking" | "savings" | "other";
  available: boolean;          // counts toward spendable money
  earmark?: string | null;     // "Vacation", "Education", …
  archived?: boolean;
  order: number;
  createdAt: number;
}

interface FinBalance {         // `finBalances`, one per account per month
  key: string;                 // `${month}|${accountId}`
  month: string;               // "YYYY-MM" — balance at the end of that month
  accountId: string;
  amount: number;
  checkedOn: string;           // ISO date it was entered
  unchecked?: boolean;         // assumed, not looked up — see §7 "Ledger"
}

interface FinLine {            // `finLines` — one of the bank's categories
  id: string;
  category: string;            // the bank's category name, 1:1
  source?: string | null;      // optional split within a category ("Camper ver.")
  kind: "income" | "expense";
  nature: "fixed" | "variable";
  status: "fixed" | "estimate" | "buffer" | "dropped"; // of the expected amount
  rules: { id: string; amount: number; every: 1 | 2 | 3 | 4 | 6 | 12; from: string; until?: string | null }[];
  overrides: Record<string, number>; // month -> amount, replaces the rules
  note?: string | null;
  archived?: boolean;
  order: number;
  createdAt: number;
}

interface FinActual {          // `finActuals`, one per line per month
  key: string;                 // `${month}|${lineId}`
  month: string;
  lineId: string;
  amount: number;              // the bank's category total for the month
  unchecked?: boolean;         // assumed (e.g. the expected amount), not seen
}

interface FinMonth {           // `finMonths`
  month: string;
  bankNet: number | null;      // the bank's own net total for the month
  closedAt: number | null;
}

interface FinDebt {            // `finDebts`
  id: string;
  name: string;
  kind: "duo" | "annuity" | "fixed";
  rate: number;                // annual, 0.0046 = 0.46%
  rateValidUntil?: string | null;
  firstPaymentMonth: string;   // before it: grace
  lastPaymentMonth?: string | null;
  graceInterest: "compound" | "simple";
  assessmentIncome?: number | null; // duo: toetsingsinkomen / year
  exemptIncome?: number | null;     // duo: draagkrachtvrije voet / year
  fixedPayment?: number | null;     // fixed
  lineId?: string | null;      // the line the bank books its payments on
  checks: { month: string; balance: number; checkedOn?: string }[]; // balance at the start of month
  payments: Record<string, number>; // month -> actually paid
  notes?: string | null;
  archived?: boolean;
  createdAt: number;
}

// Hobbies (§7) — anything done for fun: a manga, a book series, a code project, an idea.
interface Pursuit {            // `pursuits`
  id: string;
  title: string;
  kind: string;                // free text, lowercased ("manga", "book series", "code")
  status: "idea" | "queued" | "active" | "paused" | "done" | "dropped";
  where: string;               // free-text progress ("ch 87", "book 2, halfway")
  notes: string;
  link: string | null;
  rank: number;                // manual order within its status list (the queue)
  items: {                     // planned work / features / the books of a series, in order
    id: string;
    title: string;
    status: "todo" | "doing" | "done" | "dropped";
    note: string;
  }[];
  createdAt: number;
  startedAt: number | null;    // first time it went active
  finishedAt: number | null;   // set only while done/dropped
  statusChangedAt: number;
}
```

Hours' numbers (paid, logged, earned, booked, the per-code bank) are all derived at render
time by the pure modules in `src/lib/hours2/` — nothing derived is stored except each
booking's `earned` snapshot. See §7 "Hours 2.0" for the rules.

Quadrant derivation (shared helper, currently duplicated in 3 files):

```ts
function quadrantFor(urgent: boolean, important: boolean) {
  if (urgent && important) return "do";        // amber
  if (!urgent && important) return "schedule";  // sage
  if (urgent && !important) return "delegate";  // muted amber
  return "drop";                                 // dim
}
```

## 5. Apps & views

The product is an **ecosystem of small apps behind a home/launcher screen**, not one flat pile
of views (see §7 "Navigation shell" for why). The launcher (`LauncherView.jsx`) lists the apps;
each app owns its own internal navigation and is otherwise independent.

| App | Views inside it | Sub-nav | Notes |
|---|---|---|---|
| Task manager | Tasks, Templates, Recurring, Tags | bottom tab bar (4 tabs) | all lenses over the *same* task/template/tag store — not separate data, so they're bundled behind one app rather than separate launcher tiles. Matrix and Calendar *(archived)* — see below — were part of this set; Templates was later split into Templates (one-off) and Recurring — see §7 |
| Countdowns | Countdowns | none (single view) | yearly recurrence, `[042]`-style counter |
| Hours | Weeks → Week → Day, Booking, Bank; Projects (codes) | 2-tab switch (weeks/projects) + drill-down stack | **read-only** view of the hours Claude keeps (§6.2 "Hours with Claude"): days, weekly bookings, per-code bank — see §7 "Hours 2.0" |
| Day Planner *(archived)* | Day Planner | none (single view) | day plan assembled from tasks/habits/day shapes, for today or any other day — see §7. Unwired from the launcher/`App.jsx` (unused in practice); code and IndexedDB stores (`dayshapes`, `dayoverrides`, `dayplans`) left in place rather than deleted, in case it's revisited |
| Habits | Habits | none (single view) | tracked habits, streak/frequency heatmap, quick-log + backfill |
| Work tasks | Now, Projects (→ project), Board, Log | bottom tab bar (4 tabs) + project drill-down | separate from the personal Task manager (a fork, not a mode); projects link to Hours booking codes and show time logged on a task — see §7 "Work tasks" |
| Shortlist | Shortlist | 3-tab switch (won't/could/want) | won't-do/could-do/want-to-do triage over the *same* task+habit+one-off-template records — see §7 "Shortlist" |
| Ledger | Now, Months (→ month), Plan, Debts (→ debt) | bottom tab bar (4 tabs) + drill-down | personal accounting: assets, debts, monthly bank category totals, expected income/expenses and per-debt prognosis — see §7 "Ledger" |
| Hobbies | Now, Next, Ideas, Done | bottom tab bar (4 tabs) | entertainment / hobby project tracker: what's on the go, the queue, ideas, and the record; each entry has a free-text "where I am" and its own items (planned work, features, books of a series) — see §7 "Hobbies" |
| Planner | Day, Days | bottom tab bar (2 tabs) | the days Claude and the owner planned (free-form markdown notes synced from `planner/days/`, §6.2): shows a day, ticks its `- [ ]` checkboxes, edits the note as text — see §7 "Planner". Replaces the archived Day Planner's role, without its fixed structure |
| Weather | Weather | none (single view) | cycling forecast cross-checked across independent models for the user's recurring ride windows — see §7 "Weather" |
| *(not built)* | — | — | settings — see §7 |

| View | Reads | Writes | Notes |
|---|---|---|---|
| Tasks | tasks, tags | tasks | list, sort by added/priority/tag, tag filter bar |
| Countdowns | countdowns | countdowns | yearly recurrence, `[042]`-style counter |
| Matrix *(archived)* | tasks | tasks | 2×2 lens over the *same* task store — not separate data |
| Calendar *(archived)* | tasks, templates, tags | tasks | list (infinite scroll, forward-only)/week/month toggle; also projected recurring templates' future occurrences (virtual, unpersisted) — see §7 |
| Templates | templates, tasks, tags | tasks (on run), templates | one-off, single-task presets only — split from the old combined Templates view, see §7 |
| Recurring | templates, tasks, tags | tasks (the recurring anchor lifecycle), templates | recurring templates only — split from the old combined Templates view, see §7 |
| Tags | tags | tags | CRUD, 8-color curated palette |
| Hours (weeks/week/day/booking/bank) | worklog, projects, bookingcodes, bookings, hoursSettings | worklog, bookings, hoursSettings | `src/views/hours/`; all Hours data loaded once in `HoursApp` and passed down |
| Projects (Hours) | projects, bookingcodes | — | read-only list of projects and their codes with labels (`views/hours/CodesView.jsx`); the editor (`ProjectsView`) was removed when Hours became read-only |
| Work (now/projects/board/log) | workTasks, workProjects, workTags, worklog, projects, bookingcodes | workTasks, workProjects, workTags, worklog (start/stop working) | `src/views/work/`; all data loaded once in `WorkTasksApp` and passed down, like Hours |
| Ledger (now/months/month/plan/debts) | finAccounts, finBalances, finLines, finActuals, finMonths, finDebts | same | `src/views/ledger/`; all data loaded once in `LedgerApp` and passed down, like Hours |
| Hobbies (now/next/ideas/done) | pursuits | pursuits | `src/views/hobbies/`; loaded once in `HobbiesApp` and passed down, like Work |
| Planner (day/days) | plannerDays, tasks | plannerDays, tasks (a linked task follows its line's tick) | `src/views/planner/`; notes parsed by `lib/planner/note.js` |

All prototypes so far are standalone artifacts with duplicated seed data and duplicated
component logic (`Toggle`, `TagChip`, quadrant helpers, date helpers). Consolidating these into
shared modules is the first real task once this moves into Claude Code — not optional cleanup,
since several views already depend on the *same* underlying task records.

## 6. Data split: local-first personal apps, online-only work apps

### 6.1 Personal data (unchanged)

- IndexedDB is the only thing the personal apps (Task manager, Countdowns, Habits, Shortlist,
  Weather, Ledger, Hobbies) read/write during normal use. Task manager and Ledger also sync
  with the GitLab data project (§6.2) when that's switched on; their views still only read
  IndexedDB.
- Periodically (or on-demand), a full snapshot is pushed to Google Drive — one file per
  device, not one shared file, so this is **backup, not cross-device sync**: opening the app
  on a second device does not pull the first device's data. This was a deliberate choice over
  a shared-file/pull design, made specifically to avoid needing conflict resolution (merging
  the same record edited on two devices while offline). Restore (§7 "Drive backup") is a
  manual, whole-dataset replace from any device's file, never a merge, so it doesn't reopen
  that problem.
- The original GitHub-repo-via-serverless-proxy plan was superseded by Drive specifically
  because Drive tokens are safe to hold client-side, unlike a GitHub PAT.

### 6.2 GitLab sync: a gitlab.com project as the single source of truth

Started with Hours (below), then extended to the **Task manager** and **Ledger**, so Claude can
answer questions about tasks and money and edit them on request the same way it writes the
Hours timeline. Each app is a *domain* with its own top-level folder in one project, one
connection (project + token) and one commit per sync round for all of them.

**Why**: the end-of-day workflow on the work laptop (ActivityTracker running all day, then
Claude building a detailed timeline of the day from it plus the day's Claude chats, calendar,
mail and Slack) should land in Hours, so the week's bookings are made from it and the bank ends
up right. That needs one copy of Hours that both the phone and the work laptop's Claude can
read and write. The same holds for "add a task", "what's due this week", "enter November's
balances" or "how did last month compare to plan" from any Claude with the GitLab connector.

**Why GitLab** (decided over the earlier Cloudflare Worker + D1 plan, kept below as history):
Claude Desktop on the work laptop already has the GitLab connector for gitlab.com; custom
connectors are locked down there, so a self-hosted MCP server is out. A private project
needs no server, every change is a commit (audit log and undo for free), and gitlab.com's API
answers browser calls from any origin (CORS `*`) with a token, so the PWA talks to it
directly. The official GitLab MCP server has `get_repository_file`, `list_repository_tree` and
`add_commit`, which is all Claude needs.

**Setup**: a private project in the owner's *personal* gitlab.com account (e.g.
`manifest-data`), with the *work* gitlab.com account added as a member (Developer), so the
connector, signed in as the work account, can read and commit. The phone uses a personal
access token with the `api` scope (project access tokens are paid-only on gitlab.com; a
fine-grained token limited to the project is better where offered), entered on the sync screen
and kept in `localStorage`, never IndexedDB, so it can't end up in a backup export. To check:
MCP access has to be allowed for the project's top-level namespace; the docs only describe
that per group. **Membership is per project, not per folder**: whoever can read the project
(including the work account) can read every synced app's folder. That's what the per-app
switches are for (below).

**Domains** (`src/lib/sync/domains.js`; each built by `defineDomain` in `files.js`): a folder,
its stores and how they map onto files, a validator per store, an optional summary builder,
the folder's README for Claude, and labels for the sync screen. A file is an object keyed
by the record's own key, so a file is a set of records, or (folders declared `single`) one
record per file, named after its key: the merge still works on `{key: record}`
(`decode`/`encode`), and a file whose record is deleted is deleted (`delete` commit action).
- **Hours** (`sync/hours/`): `hours/days/YYYY/YYYY-MM-DD.json` (one day per file),
  `hours/bookings/YYYY/<Monday>.json` (one booked week per file), `hours/codes.json`,
  `hours/projects.json`, `hours/settings.json`, keyed by id. Days and bookings are validated
  against the codes the round ends with (codes are merged first). One file per day and week so
  each of Claude's actions (arrive, leave, a timeline, a booking) is one small file. Plus the
  app-owned calculator `hours/tools/hours.mjs` (see "Hours with Claude" below).
- **Task manager** (`sync/tasks/`): `tasks/tasks.json`, `tasks/tags.json`,
  `tasks/templates.json`, keyed by id. No summary: the raw files are what Claude needs. Tasks may
  carry the optional planning fields (`estimate`, `after`, `when`, §4), validated by
  `validatePlanning`.
- **Planner** (`sync/planner/`): only the day notes, `planner/days/YYYY-MM-DD.md`, one per day.
  The rest of `planner/` stays Claude's own folder (its README, `preferences.md`, the card
  template): the engine only touches a domain's data files and the files it owns, and this
  domain owns `planner/days/README.md` (the conventions the app reads), not `planner/README.md`.
  The notes are free-form markdown, so this is a *text* store (`text: "md"` on the store spec):
  the file is the record's `text` as is (`readFile`/`writeFile` in `files.js`), the record is
  `{ date, text }`, and the merge works per day like any one-record file.
- **Ledger** (`sync/ledger/`): `ledger/accounts.json`, `ledger/lines.json`,
  `ledger/debts.json`, `ledger/months.json`, and `ledger/balances/YYYY.json` /
  `ledger/actuals/YYYY.json` (keyed `<month>|<id>`, split per year so they stay small).
- App-owned files, rewritten by the app when their content differs: `<dir>/README.md` per
  domain (the format and what Claude may change), `<dir>/summary.json` where there is one, other
  `ownedFiles` (the Hours calculator), and the project's root `README.md` (an index of the
  folders plus the sync rules common to all; it **takes over** any README already in the
  project). `obsoletePaths` are deleted when found (`hours/summary.json`).
- **Summaries**: `ledger/summary.json`
  (net worth, assets per account with stale/unchecked flags, debts owed with next payment and
  payoff, the last 6 months' actual vs expected per line, a 12-month forecast of available
  money), built with the same pure modules the views use, so Claude reads the app's numbers
  instead of re-deriving them. Rewritten only when the content changes. A summary that fails
  to build is reported and skipped; the data still syncs.

JSON is written with sorted keys at every level and 2-space indents, so the same data is always
the same bytes. Comparisons are on that canonical form, so Claude's own formatting or key order
never reads as a change.

**Sync engine** (`engine.js`, pure over two adapters: `gitlab.js` and `local.js`, IndexedDB):
the local stores stay the working copy and the views don't know sync exists. A round, over
every domain switched on:
1. Lists the project's whole tree (one paginated call). A file whose blob id matches the
   stored one isn't fetched again.
2. **Three-way merge per record** (`merge.js`) against the base, the file as it was at the
   last sync (store `hoursSync`, DB v16 — the name dates from Hours-only sync): only local
   changed → push; only remote changed → pull; both → **the project wins** and the local
   version goes on a conflicts list with "use mine" (decided: the repo wins). Deletes go both
   ways.
3. **Validation** of everything pulled, per domain: Hours refuses a day with an unknown code,
   overlapping or out-of-order segments, bad times, or an open segment that isn't last; Task
   manager a task/template/tag missing its required fields or with a bad date, tag list or
   recurrence; Ledger amounts that aren't whole cents, keys that don't match `<month>|<id>`,
   unknown enum values, bad months or rules. A refused record isn't stored locally and isn't
   pushed over either, and is reported on the sync screen until fixed in the project. A file
   that isn't JSON is left alone the same way.
4. One commit with every changed file of every domain (`update` actions carry the file's
   `last_commit_id`, so a concurrent commit makes GitLab refuse it). On that refusal the round
   starts over, re-reading everything (up to 3 attempts).
5. Then the pulled records are applied locally in one transaction, skipping any record that
   changed locally since it was read (that edit is pushed next round, never lost), and the new
   base is saved. Bookkeeping of domains not in the round is kept as it was.
6. Safety net, per domain: if the project has none of a domain's files left but this device
   has synced data for it, the round refuses ("the repo wins" would otherwise delete
   everything locally).

First connect starts with an empty base, so it **is** the migration: records only on the phone
go up, records only in the project come down, and on a record in both the project wins. An
existing Hours-only connection (config without `domains`) gets every domain switched on, and its
next round is that first sync for Task manager and Ledger.

**Per-app switches**: the sync screen has an on/off per domain (`config.domains` in
`localStorage`). Switching one off forgets its bookkeeping and conflicts and leaves both copies
as they are; switching it on again is a first connect for that domain.

**When** (`scheduler.js`): on app start, on returning to the app, on coming back online, 3s
after any write to a synced store (the repos call `notifyLocalChange()`), every 5 minutes while
visible, and "sync now". One round at a time. Pulled changes emit `data-changed` with the
store names; hooks reload when one of theirs changed (`onStoresChanged`). **PR previews never
sync**, so a test build can't write real data. `hoursSync` is device bookkeeping and is never
restored from a backup.

**Recurring tasks** (`lib/templateAnchors.js`): a recurring template keeps one open "anchor"
task, and completing it in the app spawns the next. When Claude (or another device) completes
one, the phone adds the next occurrence after the round that pulled it: the later of the
schedule's first occurrence on or after today and the one after the latest completed
occurrence, so completing early never re-creates the same date. The same check runs on load
(as before). Checks run one at a time so two can't each add an anchor. Claude is told not to
create occurrences itself, and to complete rather than delete one.

**UI**: a status line ("synced 2m ago", "changes waiting", "offline", "n to check", "off for
this app") under the Hours weeks header, the Tasks header and the Ledger Now header opens the
shared sync screen (`views/SyncView.jsx`): connect (project + token), status and errors, the
per-app switches, records refused from the project, conflicts with use mine / dismiss, change
token, disconnect (local data stays).

**Hours with Claude** (decided: the Hours app fades out to a read-only view; Claude on the work
laptop does every Hours operation). The owner's loop: work → "make the timeline" → confirm the
logs and times → "book the week" → confirm the suggested booking → done. Office arrival and
departure are a one-line ask too.
- **The calculator** (`src/lib/hoursCalc/`: `core.js` pure, `main.js` the CLI): the app's own
  `hours2` math, bundled by `npm run build:cli` (`scripts/build-cli.mjs`, esbuild) into one
  dependency-free file, `src/lib/sync/hours/tools/hours.mjs`, committed, and written by the
  app to `hours/tools/hours.mjs` like a README. Claude copies it and the week's files into its
  code sandbox and runs it with Node: `week`, `day`, `suggest` (the app's `proposeBooking`
  plus an editable draft), `book` (checks a draft: 8h per workday, quarter hours, known
  non-archived codes, allowed labels and their weekly maximum, no blockers, the week over;
  prints/writes the exact booking file), `bank`, `codes`. "Today" is the Europe/Amsterdam clock
  (the sandbox runs on UTC). Decided over a GitLab CI job (runner setup, push rights for the job
  token) and over Claude doing the math itself (not trustworthy for the bank). A test fails
  while the committed bundle differs from a fresh build, and another runs it with `node` on a
  copy of a data folder.
- **Bookings carry `bankAfter`** (the bank per code after that week), so the calculator needs
  only the latest booking before a week, not the whole history; without one it falls back to
  the opening balance plus every booking it was given, and says so. Bookings may also carry
  `by` and, per line, an employer `label` and a `note`. Labels are declared on the code
  (`labels: [{ label, name, maxWeekMin }]`, e.g. 320 Vrijgestelde uren on Algemeen 240, at most
  4h a week); the bank only follows the code. A booked week is final: `--rebook` only for the
  latest booked week, so no later `bankAfter` goes stale.
- **The timeline**: Claude builds the day's segments from ActivityTracker, chats, calendar,
  mail and Slack (existing segments are the frame), unclear work on "no code yet" with a note,
  checks the day with the calculator, shows it, and commits only after the owner confirms.
  `timeline: { by, at, summary, before? }` marks the day; the day view shows it (with the
  earlier version if `before` is there). The math never reads `timeline`.
- **Migration** (one-time, by the first phone sync on this version): the old layout
  (`hours/worklog/YYYY-MM.json`, `hours/bookings.json`) is the domain's `legacy` layout. Its
  files are pulled with the usual three-way merge (so a timeline Claude wrote into an old month
  file the phone hadn't pulled yet survives), checked against the phone's and the project's
  codes, written in the new layout, and deleted, all in one commit. An old file holding a
  record that can't be moved (invalid, or a conflict) is kept and reported until fixed.
  `hours/summary.json` is deleted. The calculator also reads the old layout.
- **The app, read-only**: weeks (bank, today, weeks), week, day, booking, bank and the codes
  list only show; every Hours editor is gone (today panel, segment editor, notes inputs, the
  booking grid, the opening-balance form, the projects/codes editor), and Work tasks no longer
  clock Hours. Sync still runs both ways, so a change on the phone (there are none now) would
  still be pushed.

**Rules for Claude** (decided; in each folder's README):
- Hours: every number comes from the calculator, never from hand math. Days in a booked week
  are off-limits; a timeline and a booking are written only after the owner confirms them;
  booking files only from `book` output. Corrections to other days in unbooked weeks are
  evidence-based and confirmed, never to make up hours. Codes, projects and settings change
  only when the owner asks; unknown work is "no code yet". Notes are short and about the work
  (no copied message content).
- Task manager: change only what was asked; complete (never delete) recurring occurrences and
  leave the next one to the app; new tags only when asked.
- Ledger: amounts in whole cents; numbers from `summary.json`; enter month figures only as
  given, never guess; no new lines without confirmation; close a month only when told; never
  delete history unless asked.
- Everywhere: read right before writing, change only the records meant, small commits with a
  descriptive message, never edit READMEs or summaries or remove a data file.

**Prompts** (Claude with the GitLab connector):
- *"I'm at the office." / "I'll leave at 17:15."* (with hours/README.md as the project
  instructions of the work Claude)
- *"Build today's timeline for my hours. Follow hours/README.md in the GitLab project
  <owner>/manifest-data."*
- *"Book this week."*
- *"What's due this week? My tasks are in the GitLab project <owner>/manifest-data, see
  tasks/README.md."*
- *"Here are November's balances and category totals: … Enter them in my ledger
  (<owner>/manifest-data, ledger/README.md)."*

**Still open**: employer policy on keeping work-hours data and the derived timeline in a
personal gitlab.com account. Notes are kept short and about the work to limit what's in there.
With the work account a member of the project, it can read the personal folders too: switch
an app off, or keep the work account out of the project, if that's not wanted.

#### Superseded: online-only on Cloudflare

The earlier plan (a Cloudflare Worker with `/api/*` for the PWA and `/mcp` for Claude, D1,
Cloudflare Access, OAuth for the MCP side, moving the PWA's hosting) was shelved and is now
replaced by the above: it needed a custom MCP connector, which the work laptop's Claude can't
add, a hosting move that would have reset every device's personal data, and a server to run.
The Work tasks app it planned was built local-first instead (§7 "Work tasks").

## 7. Open decisions carried over from prototyping

These came up in the process and were deliberately deferred — listed here so they aren't lost:

- **Shared schema**: tasks/templates/tags currently exist as separate copies per prototype
  file. Real build needs one module.
- **Tag deletion cascade**: undecided whether deleting a tag should cascade-remove it from
  tasks/templates, block deletion while in use, or something else.
- **Tag grouping simplification**: grouping-by-tag currently uses only a task's *first* tag.
  Multi-listing under every tag it has is more correct but adds real complexity (a task
  appearing twice needs careful handling for tap-to-toggle etc.).
- **Calendar + unscheduled tasks**: tasks with neither a `startDate` nor a `dueDate` are
  invisible in the calendar view. Decide if that's intentional (calendar = dated tasks only,
  task list = everything) or if an "unscheduled" tray is needed.
- **Local/OS calendar integration (skipped)**: considered connecting the Calendar view to the
  device's native calendar (read-only, no-login, like TickTick's "Subscribe Calendar"). Not
  possible from a PWA — no browser exposes device calendar read access; that's a native-app-only
  API (Android `CalendarContract`, iOS EventKit). Would require moving off pure PWA (e.g.
  Capacitor + a calendar plugin), which conflicts with §1's PWA-only stance. If revisited without
  going native, `.ics` import/export is the lightweight fallback — not started.
- **Google Calendar integration (archived)**: unwired — `CalendarView.jsx` no longer calls
  `useGoogleCalendar` or shows the connect/manage buttons, and the GIS script tag is gone from
  `index.html`. Unused in practice, and Google blocks its sign-in inside embedded WebViews such
  as the Android wrapper. Code, hooks and the `gcalEvents`/`gcalMeta`/`calendarSettings` stores
  are left in place (event rendering is fed an empty list) in case it's revisited — re-wiring
  also means restoring the GIS `<script>` in `index.html`. Original design notes: read-only sync of every calendar on the
  signed-in user's account (not just their primary calendar — enumerated via
  `users/me/calendarList`) into the Calendar view, entirely client-side (no backend, per §1) — auth
  via
  Google Identity Services' OAuth token client (`src/lib/googleAuth.js`, GIS script loaded in
  `index.html`), scoped to `calendar.readonly`. Two other approaches were considered and rejected:
  an "app password" (Google doesn't support one for the Calendar API — OAuth is required
  regardless), and the account's secret `.ics` URL (safer to leak — read-only and revocable
  independent of the whole Google account — but `calendar.google.com`'s ICS endpoint doesn't send
  CORS headers, so fetching it from a static PWA would need a small stateless proxy, which OAuth
  avoids).
  - **Token storage (deliberate)**: the OAuth access token is kept only in `googleAuth.js`'s
    module-level memory, never written to IndexedDB/localStorage — a leaked token is short-lived
    (~1h) and read-only rather than a durable secret sitting in storage. Only a boolean
    "previously connected" flag persists (`usePersistentState`, `manifest.gcal.connected`), which
    drives a **silent** (`prompt: ""`) token re-request on load rather than a popup; if that
    fails (expired Google session), the UI just falls back to the last-synced cache until the
    user reconnects.
  - **Show/hide vs. disconnect**: a plain click on the connect button (`GoogleCalendarButton.jsx`)
    once connected only flips a second persisted flag, `manifest.gcal.visible`
    (`usePersistentState`) — it hides or reveals the already-cached events with no network call,
    no re-auth, and no cache wipe. Actually disconnecting (`revokeGoogleAccess` plus dropping the
    `gcalEvents`/`gcalMeta` caches, which requires interactive re-auth to undo) is right-click
    only, so the destructive action isn't one accidental click away from the show/hide toggle.
  - **Cache + incremental sync**: `src/lib/googleCalendarSync.js` lists every calendar on the
    account (`users/me/calendarList`, skipping ones marked `deleted`) and syncs each one
    independently — Google issues `syncToken`s per calendar, not per account, so `gcalMeta`
    (`src/lib/gcalRepo.js`) holds one row per calendar (keyed by `calendarId`) rather than a
    single fixed row, and does a full resync of just that calendar if its token goes stale (API
    returns 410). One calendar failing (e.g. a stale grant on a single shared calendar) doesn't
    block the others; it only surfaces as an error if every calendar failed. First sync per
    calendar falls back to a bounded `[-30d, +730d]` window, matching the Calendar view's own
    list-mode horizon. Fetched events are normalized (`{key, id, calendarId, calendarSummary,
    summary, start, end, allDay, htmlLink}`) and cached in the `gcalEvents` IndexedDB store, keyed
    by `${calendarId}:${eventId}` since an event id is only unique within its own calendar
    (`DB_VERSION` 3 — the store is recreated rather than migrated on the version bump, since this
    is a rebuildable read-only cache, not user data; see `ensureStore` guard in `db.js` for why
    every other store creation is idempotent regardless). Calendars that disappear from the
    account (removed, unsubscribed, access revoked) have their cached events and meta dropped on
    the next sync.
  - **Rendering**: `CalendarView.jsx` renders gcal events as a third, read-only occurrence type
    alongside real tasks and virtual recurring occurrences — no checkbox/edit/delete, tapping
    opens the event on calendar.google.com. `datesForGCalEvent` expands one event into every local
    day it touches (all-day spans use Google's exclusive `end.date`; timed events use local day
    boundaries).
  - **Per-calendar color + show/hide**: since one account can sync several calendars, each event's
    left border/label is colored per its own `calendarId` rather than one flat color, and the
    label names the calendar itself (`calendarSummary`) instead of a generic "google calendar" —
    the point being to tell calendars apart, not just flag "this came from gcal". Colors and a
    `hidden` flag live in a new `calendarSettings` IndexedDB store (`DB_VERSION` 7,
    `src/lib/calendarSettingsRepo.js`), one row per calendar keyed by `calendarId` like `gcalMeta`.
    Unlike `gcalEvents`/`gcalMeta`, this is a user choice, not a rebuildable cache, so it's a plain
    `ensureStore` rather than recreated on a version bump. `syncGoogleCalendar` keeps it in sync
    with the account's calendar list: a newly-discovered calendar gets a default color cycling
    through `TAG_PALETTE` by discovery order and starts visible, an already-known one keeps its
    color/hidden choice but picks up a renamed summary, and a calendar that disappears from the
    account has its settings row dropped alongside its events/meta. `useCalendarSettings.js`
    exposes `colorFor`/`isHidden` lookups (falling back to a steel-blue default before a
    calendar's row exists) plus `setColor`/`setHidden`; `CalendarView.jsx` filters `gcal.events` by
    `isHidden` before building the per-day event map, so a hidden calendar's events don't appear
    anywhere (list/week/month rows or month-grid dots). `ManageCalendarsModal.jsx` (opened from a
    gear icon next to the connect button, shown once connected) lists every synced calendar with
    its color dot (tap to open a `ColorPicker` — the same `TAG_PALETTE` swatch picker `TagsView`
    uses for tags, factored out to `src/components/ColorPicker.jsx`) and an eye/eye-off toggle for
    `hidden`; there's no add/remove here since the calendar list itself is owned by Google.
  - **Setup required per deployment**: needs a Google Cloud OAuth client ID (not secret, but
    project-specific — see `.env.example`) with the dev and deployed origins authorized; wired
    into the GitHub Pages build via a `VITE_GOOGLE_CLIENT_ID` repo variable
    (`.github/workflows/deploy.yml`). The connect/disconnect button
    (`GoogleCalendarButton.jsx`) renders nothing until that's configured, so the feature is
    invisible rather than broken for anyone who hasn't set it up.
- **Weather (implemented)**: recurring per-ride forecast checks, entirely client-side (no backend,
  per §1). A `RideWindow` (`src/lib/rideWindowsRepo.js`, `rideWindows` IndexedDB store) models a
  whole commute *route*, not a single spot on it — label, an ordered `stops` array (each a geocoded
  `{label, lat, lon}`), and a weekly `days`/`startTime`/`endTime` window shared by every stop (same
  `{days}` shape as `Template.recurring`, see §4). Pre-route records stored one `{lat, lon,
  locationLabel}` directly on the window; `rideWindowsRepo.listRideWindows` migrates those on read,
  merging legacy records that share the exact same days/startTime/endTime into one multi-stop route
  (that recurrence match is what identifies "same commute, different waypoint" rather than a
  coincidence) and leaving already-migrated records alone. `src/lib/openMeteo.js` talks to
  Open-Meteo — free, keyless, CORS-enabled, and able to return several independently-run forecast
  models (`ecmwf_ifs025`, `gfs_seamless`, `icon_seamless`) from one request, which is what makes
  cross-checking sources possible without a server proxy (most providers need either an API key or
  a `User-Agent` header the browser won't let JS set — Google Calendar's read had the same shape of
  problem, see above). Raw hourly forecasts are cached per rounded lat/lon (`weatherCache` store,
  `src/lib/weatherCacheRepo.js`, two-decimal key — well under model grid spacing) with a 45-minute
  TTL (`useCyclingForecast.js`), so stops shared across (or repeated within) routes share one fetch
  and a stale cached forecast is served (flagged) if a refetch fails, e.g. offline.
  `src/lib/cyclingWeather.js` turns a route's weekly rule into this week's upcoming occurrences,
  slices each occurrence's hourly data per stop per model, and combines per-stop aggregates into one
  route-level reading per model (`combineStops` — coldest/wettest/gustiest stop wins, same "worst
  case" philosophy as across models, since a rider hits every stop) before classifying a verdict
  (good/caution/poor) from cycling-specific thresholds (rain, gust, cold) plus a separate
  `disagreement` flag when models diverge past a threshold — the actual point of checking multiple
  sources rather than one. Severity is driven by the worst model, not an average, so a cyclist
  glancing at just the summary still gets the same warning a model-by-model read would give. No
  geocoding cache — location search (`geocodeLocation`) is a one-off lookup when adding a stop in
  `RideWindowEditModal`, not a recurring call.
  - **Day switcher (implemented)**: `WeatherView` shows one day at a time instead of every window's
    full week stacked together — a chip strip (today .. `HORIZON_DAYS - 1` days out, exported from
    `cyclingWeather.js` so the UI can't drift out of range with the data it navigates) picks the
    selected date, with a small dot marking days that have at least one occurrence. Only future days
    are navigable (today included) since past occurrences aren't meaningful for a forecast. Windows
    whose forecast fetch failed outright (no cache to fall back on, so no occurrences at all) are
    listed separately below the day's cards rather than silently disappearing from every day.
  - **Wind favorability (implemented)**: `RideWindow.direction` (an optional 8-point compass bearing,
    `COMPASS_POINTS` in `cyclingWeather.js`, picked in `RideWindowEditModal`) records which way the
    rider actually travels. `openMeteo.js` additionally requests `wind_direction_10m`; `windRelation`
    compares that (circular-averaged across the window's hours and across models, via
    `circularMeanDeg`) against the heading to classify each occurrence as headwind/tailwind/crosswind.
    A sustained headwind (not gusts — gusts already drive the poor/caution thresholds above) adds its
    own caution/poor reason and is also surfaced as its own line on the occurrence card; tailwind and
    crosswind are informational only and never worsen the verdict. Windows with no `direction` set
    skip this entirely rather than showing a meaningless relation.
- **Recurring templates on the Calendar (implemented)**: a recurring template has exactly one
  open, real "anchor" `Task` at a time, linked via `Task.templateId`. It's instantiated when the
  template is created (or recurring is switched on), dated on the schedule's actual **first
  occurrence on or after today** (`firstOccurrenceOnOrAfter` in `src/lib/recurrence.js` —
  today itself if it already matches the rule, otherwise the next matching date; never just
  "today" regardless of the rule). It's then re-instantiated whenever the current anchor is
  resolved — either *completed*, or *deleted* (deletion is treated as "skip this occurrence",
  not "end the series" — see below) — stepped forward from the anchor's own planned date
  (`advanceOnce`), not from today's date, so resolving an occurrence early never skips ahead in
  the schedule. This sidesteps the "browsers can't run JS in the background" problem entirely —
  there's no scheduler to run, just a resolution-triggered handoff
  (`useTasks.spawnNextOccurrence`), called from both `toggleTask` and `removeTask` so it applies
  no matter which view (Tasks/Matrix/Calendar) completes or deletes it. `useTemplates`
  self-heals on every load: any recurring template missing an open anchor (a new template,
  `recurring` just switched on, or an anchor that somehow still ended up missing) gets one
  created on the schedule's first occurrence on/after today. The Calendar additionally projects
  further **virtual** occurrences beyond the anchor — computed on demand for whichever date
  range is on screen (`occurrencesInRange`), never persisted. Tapping a virtual occurrence opens
  `TemplateEditModal` (editing the series, not one occurrence) rather than a task; virtual
  occurrences have no checkbox and can't be completed, since they aren't real tasks yet.
  Distinguished visually from real occurrences with a dashed left border + a repeat icon
  (list/week rows) or a hollow vs. filled dot (month grid).
  - **Anchor date field**: `Template.recurring.dateField` ("due" | "start" | "both", default
    "due") controls whether an instantiated occurrence gets a `dueDate`, a `startDate`, or both
    (set to the same occurrence date — there's no due-offset between them; see the still-open
    item below). Chosen via a `Segmented` control in the template builder and
    `TemplateEditModal`. `recurrence.occurrenceDates(template, date)` is the shared helper both
    `useTemplates.ensureAnchor` and `useTasks.spawnNextOccurrence` use to turn an occurrence date
    into the `{startDate, dueDate}` pair actually stored on the task.
  - **Deleting the anchor = skip, not end series**: `useTasks.removeTask` treats deleting an
    open (`!done`) anchor task the same as completing it — it calls `spawnNextOccurrence` (keyed
    off the deleted task's own planned date) before removing it, so a new anchor takes its place
    immediately instead of the template silently losing its anchor (and disappearing from the
    Calendar's virtual-occurrence projection, which needs an anchor date to project from) until
    the next load's self-heal. Deleting a *completed* occurrence (history cleanup) does not
    re-spawn, since completing it already did.
  - **Note on `setState` updaters**: `toggleTask`, `removeTask`, and `updateTemplate` compute the
    updated/removed record from the hook's own state (not the `prev` passed into the
    `setTasks`/`setTemplates` updater) before calling
    `putTask`/`deleteTask`/`spawnNextOccurrence`/`ensureAnchor`. React may invoke an updater
    function more than once per call (e.g. Strict Mode in dev); `putTask`/`deleteTask` are
    idempotent either way, but `spawnNextOccurrence` mints a new task id, so running it twice
    would double up the next occurrence.
- **Hours: multi-project tracking (implemented, superseded by Hours 2.0 below)**: reworked from one clock-in/out
  session per day to a sequence of `WorkSegment`s per day, each tagged to a `Project` (or
  `projectId: null` for a break) — see §4. The day is a small state machine: **not
  started** -> clock in (explicit project-or-break picker, no default selection, so a
  quick clock-in can never silently land on the wrong project) -> **started** (current
  segment open) -> **switch** (closes the open segment, opens a new one on a different
  project/break — also how you log a break, there's no separate break field anymore) or
  **clock out** (closes the open segment, no new one follows) -> **done**. `isCompleteEntry`
  now means "last segment closed", not "single start+end pair set"; balance/worked-minutes
  math is otherwise unchanged, just computed from `entry.segments` (`src/lib/timeUtils.js`).
  The day-row/backfill edit panel (`HoursView.jsx`) became a small list editor of segment
  rows (project select + start/end + delete) instead of one start/end/break form — reuse
  over a drag/resize timeline, since editing a handful of rows in a personal tracker didn't
  justify that complexity. Hours gained a second view, Projects (`ProjectsView.jsx`,
  `useProjects.js`, `projectsRepo.js`), a straight copy of Tags' CRUD pattern; `NavBar.jsx`
  was generalized to take an `items` prop (was hardcoded to Task Manager's 4 tabs) so Hours
  could get its own 2-tab log/projects switch. Project deletion doesn't cascade, same
  as tags — a stale `projectId` left on a worklog segment just renders as `"?"`.
  - **Migration**: pre-this-change `WorkLogEntry` rows (`{date, start, end, breakMin}`)
    are rewritten to the segment shape inside `db.js`'s `upgrade()` transaction itself
    (`DB_VERSION` 10), not lazily on read — a lazy migration in `hoursRepo.js` was tried
    first and had a real race: `useHours` and `useProjects` both fetch on mount, and
    `useProjects`'s independent read could return before the migration's write (creating
    the fallback project) landed, showing `"?"` for one load. Running it inside the
    versionchange transaction means every entry is migrated, and the fallback project
    created, before `getDB()` resolves for *any* caller. Old entries recorded only a
    break *duration*, not when it happened, so the break is placed as a synthetic
    trailing segment — this keeps the visible start-end span and total worked minutes
    identical to the original entry, it just can't recover the break's real position in
    the day. Migrated segments are tagged onto a fixed-id `"general"` project
    (`legacy-general`) created on demand, rather than reattributed to whichever project
    happens to be first in the list.
- **Templates vs. routines/checklists (resolved — see "Day Planner" below)**: templates
  were simplified to single-task presets. The earlier "bundle of N tasks run together" concept
  became `DayShape`, built as part of the Day Planner app rather than a Templates variant, since
  its job is carving out a day's fixed time (commute/work/routine blocks), not producing tasks.
- **Day Planner (implemented, later archived)**: unwired from the launcher and `App.jsx`'s
  `APPS` map (unused in practice) — the code, `DayShape`/`dayoverrides`/`dayplans` stores, and
  the rest of this section are left as-is rather than deleted, in case it's revisited. A
  single-view app, `DayPlannerView.jsx`, answering "what should
  I do on a given day, and how much free time is left" from data the other apps already own — no
  new task/habit source of truth, just a composition layer (`src/lib/dayPlan.js`) plus three small
  new stores. It defaults to today but a prev/next day nav (plus a "today" jump) lets it plan any
  date, forward or back — useful for e.g. planning tomorrow's day the night before.
  - **DayShape**: `{ id, name, wakeMinutes, blocks: [{id, label, anchor, startMinutes?,
    durationMinutes}], weekdays }` (`dayshapes` store) — a named set of blocks (commute, work,
    routines), assignable to weekdays as a default (`weekdays`, 0=Mon..6=Sun, same convention as
    `Template.recurring.days`) with a one-tap per-date override (`dayoverrides` store, at most one
    row per date, only written when it differs from the weekday default). Managed from Day
    Planner's own `DayShapeEditModal.jsx` rather than a settings screen (still §7 "Settings view:
    doesn't exist yet"). `dayShapeForDate(dateISO, weekday)` (`useDayShapes.js`) already took an
    arbitrary date, not just today, so no change was needed there to support planning other days.
  - **Wake time as the day's anchor, chained vs. fixed blocks**: each block's `anchor` is either
    `"fixed"` (a specific clock time, `startMinutes`) or `"chained"` (starts right where the
    previous block in the list ends, or at the day's wake time if it's first) — `resolveBlocks`
    (`dayPlan.js`) walks the block list in array order to compute each one's actual start/end, so
    reordering blocks in `DayShapeEditModal` is a real control, not cosmetic. This lets a sequence
    like wake → morning routine → commute all shift together when wake time changes (so "when can
    I leave for work" and "when do I get home" fall out of the block chain instead of needing a
    dedicated field), while something like dinner or a bedtime routine can stay pinned to a fixed
    clock time regardless of how the day before it ran. Legacy blocks (no `anchor` field, only
    `startMinutes`) resolve as `"fixed"`, their original behavior — no migration needed. Wake time
    itself resolves date override → DayShape's own `wakeMinutes` → the `DAY_START_MIN` (06:30)
    fallback constant; there's still no per-day sleep-end setting, so `DAY_END_MIN` (23:00) stays
    a global constant, same posture as `WeekTarget` defaulting to 40h.
  - **Ad hoc extra blocks per date**: `dayoverrides` rows can also carry `wakeMinutes` (a one-off
    wake-time override) and `extraBlocks` (blocks that exist only for that one date — e.g. "airport
    commute" — never promoted into a DayShape template), managed from the Day Planner's "plan"
    button (`PlanDayModal.jsx`) alongside habit/task planning below, rather than from
    `DayShapeEditModal`, which only edits weekday templates.
  - **Planning is opt-in (changed)**: nothing shows up on a day's plan by default anymore. A new
    `dayplans` store (`{ date, habitIds, taskIds }`, via `useDayPlanItems.js`) holds an explicit
    per-date list of what's been planned; both habits and tasks require being added there before
    they're scheduled. This replaced the old "every positive habit with an estimate is on the plan
    every day" default (too noisy for the common case of *not* planning most habits daily) — a
    task's usual due/start-date-driven inclusion (`isTaskForDate`, unchanged) still applies
    independently, so a genuinely due task still shows without being explicitly planned, but
    planning a task for a day no longer requires (and never sets) a `startDate`/`dueDate` — the two
    are deliberately decoupled, since "work on this today" and "this is due today" are different
    facts about a task. An item that's explicitly planned gets an unplan (`×`) affordance in the
    timeline (`ItemRow`/`OverflowRow`'s `onUnplan`); a task that's *also* due keeps showing even
    after being unplanned, which is intentional (unplanning only removes the opt-in flag, not the
    due date), and its "planned + due" label makes that legible.
  - **`Task.estimatedMinutes?`/`Habit.estimatedMinutes?`**: optional; unset items simply don't
    enter the time budget.
  - **Fill algorithm** (`buildDayPlan`): resolved blocks (see above) carve fixed time out of the
    planning window; what's left ("discretionary" time) is greedily filled — planned habits first
    (quick, routine-anchored), then planned tasks by quadrant rank (`do` > `schedule` > `delegate`
    > `drop`) — and whatever doesn't fit is reported as `overflow` rather than silently dropped.
    Google Calendar events are merged into the rendered timeline for visibility only; they're never
    subtracted from the budget (they typically overlap a fixed work block already, and multi-day
    timed events are a known gap — only an event whose local start day matches is shown, the same
    boundary CalendarView's own multi-day handling draws).
  - **Manual reorder of planned habits/tasks**: `dayplans`' `habitIds`/`taskIds` arrays were
    already ordered (insertion order from `planHabit`/`planTask`) but that order went unused —
    habits scheduled in whatever order the global `habits` list happened to have them, tasks
    always by quadrant rank. Up/down chevrons on each timeline row (`ItemRow`/`OverflowRow` in
    `DayPlannerView.jsx`, same affordance as `DayShapeEditModal`'s block reorder) now swap
    adjacent entries via `useDayPlanItems.js`'s `moveHabit`/`moveTask`, and `buildDayPlan` reads
    that array position back out: habits schedule in `habitIds` order outright, while tasks sort
    by position within `taskOrder` first and quadrant rank only as a fallback/tiebreak — so an
    explicitly planned task's manual position overrides its quadrant, but a task that's only on
    the plan because it's due today (never explicitly planned, no entry in `taskOrder`) still
    falls back to quadrant-rank order, sorting after every manually-ordered one. The timeline
    also now shows each row's end time (not just start), so consecutive rows' shared boundary —
    and any gap between rows — reads without doing startMin+duration arithmetic.
  - **Overflow actions**: "squeeze in" is ephemeral, unpersisted UI state (a `Set` of
    `"task:<id>"`/`"habit:<id>"` keys, reset on reload) that forces an item onto the plan on top
    of the normal fill, overbooking the day rather than failing to place it — the budget number
    goes negative and the progress bar and free-time figure flip to the danger color. "Defer →
    next day" is a real mutation (`updateTask`, pushing `dueDate`/`startDate` to the day after
    whichever day is being viewed) and is task-only — deferring a habit's "due" state isn't a
    meaningful action since habits have no date field to push.
  - **Completion is today-only**: `toggleTask`/`logEntry` stamp the real current time, so marking
    something done only makes sense while viewing today — the checkbox is read-only (dimmed, no
    click handler) when browsing a different day, even though the rest of the plan (fixed blocks,
    scheduled items, overflow, squeeze/defer) stays fully interactive on any date.
- **Matrix and Calendar (archived)**: unwired from `NavBar.jsx`'s `NAV_ITEMS` and
  `TaskManagerApp.jsx`'s `VIEWS` map (unused in practice), same posture as Day Planner above —
  `MatrixView.jsx`/`CalendarView.jsx` and everything they depend on (Google Calendar sync, the
  `gcalEvents`/`gcalMeta`/`calendarSettings` stores, `src/lib/recurrence.js`'s
  `occurrencesInRange`) are left in place rather than deleted, in case either is revisited.
  `TaskManagerApp`'s active-tab state falls back to Tasks if a persisted tab key
  (`manifest.taskmanager.active`) no longer resolves to a wired view, so an existing install with
  "matrix" or "calendar" persisted doesn't hit a blank screen.
- **Templates split into Templates and Recurring**: the old combined Templates view mixed
  one-off, single-task presets with recurring templates (schedule builder, countdown badge,
  anchor-task lifecycle) in one list with a per-item "one-off vs. recurring" branch. Split into
  two views/nav tabs so each is a plain list of one kind of thing: `TemplatesView.jsx` (one-off
  only, keeps the "run" button and run log) and `RecurringView.jsx` (recurring only, keeps the
  schedule builder and countdown badge, no run button since an anchor task is already live).
  Both still read/write the same `templates`/`useTemplates` store — filtered client-side by
  `!!template.recurring` — so editing a template's recurring flag (`TemplateEditModal.jsx`,
  shared by both views) moves it between the two views rather than needing a migration. The
  shared row rendering (`TemplateRow.jsx`, with its countdown badge) was factored out since both
  views need it; each view keeps its own persisted filter/group-by-tag state
  (`manifest.templates.*` / `manifest.recurring.*`).
- **Work hours (reworked, superseded by Hours 2.0 below)**: single session per day only (no split days). No export needed
  (confirmed). Reworked from a per-week target/progress-bar model into a running flex-time
  **balance**: the primary UI is clock in (log a start time) / clock out (log an end time +
  break), and each completed day's `worked - normalDayMin` (default 8.5h/day, user-configurable)
  is folded into a balance shown at the top of the view — carried across weeks, not reset weekly.
  The week list below it is now secondary: browsing/backfill/correction of individual days via
  the existing full start/end/break edit panel, which still works on any day including today.
  `weektargets` (IndexedDB store) was dropped (`db.js` v8) since the balance is derived from
  `worklog` at render time rather than tracked against a separate per-week figure.
- **Navigation shell (resolved)**: 7 views was too many for a standard bottom nav (~5 max), and
  the earlier icon-only 7-wide bar (`NavBar.jsx`) was a stopgap, not a real IA decision. Resolved
  by restructuring as an ecosystem: a home/launcher screen (`LauncherView.jsx`) lists three apps
  — task manager, countdowns, hours — `App.jsx` switches between the launcher and the active
  app's shell (`src/apps/*.jsx`), and each app owns its own internal nav. Task manager keeps a
  bottom tab bar (`NavBar.jsx`, trimmed from 7 to 5 task-store views, then to today's 4 — Matrix
  and Calendar were later archived and Templates split into Templates/Recurring, see above);
  countdowns and hours are single-view apps with no sub-nav. Every app shell renders a fixed `TopBar.jsx` (back arrow
  + app name) so there's always a way back to the launcher independent of that app's own nav.
  Top-level active app persists via `usePersistentState` (`manifest.nav.app`); task manager's
  active tab persists separately (`manifest.taskmanager.active`).
- **Drive backup (archived)**: unwired from the launcher header and `BackupsModal.jsx`, for the
  same reasons as Google Calendar above; `driveAuth.js`, `driveBackup.js`, `useDriveBackup.js`
  and `DriveBackupButton.jsx` are left in place. File export/restore ("Restore + export" below)
  is now the only backup path. Original design notes: per-device backup of the entire local dataset to Google
  Drive, entirely client-side (no backend, per §1) — resolves §6's sync design. Auth is a
  second, independent OAuth token client (`src/lib/driveAuth.js`, same GIS pattern as
  `googleAuth.js`) scoped to `drive.appdata` rather than `calendar.readonly` — deliberately
  separate from the Calendar token client so connecting/disconnecting one feature never
  touches the other's grant, even though both share the same `VITE_GOOGLE_CLIENT_ID` (a scope
  is requested per token client, not baked into the client id itself).
  - **Per-device, not shared**: a random id (`crypto.randomUUID()`, `src/lib/deviceId.js`,
    persisted in `localStorage` as device identity rather than app data) names each device's
    backup file (`manifest-backup-{deviceId}.json`). Backups are push-only; reading a file
    back only happens through a manual restore (below), which replaces rather than merges —
    so two devices never need to merge; see §6.1 for why that was chosen over a
    pull/shared-file design.
  - **Storage location**: Drive's `appDataFolder`, a hidden space scoped to the app itself —
    invisible in the user's normal Drive UI, no folder-picker needed, and not readable by other
    apps. `src/lib/driveBackup.js` finds-or-creates the device's file there (cached file id in
    `localStorage` so a routine backup is a single `PATCH` media upload, not a list-then-write
    round trip; falls back to searching by name, then creating, if the cached id 404s).
  - **Snapshot shape**: `src/lib/backupSnapshot.js` dumps every IndexedDB object store into one
    JSON blob (`{version, exportedAt, stores}`), reading `db.objectStoreNames` dynamically
    rather than a hardcoded list so a newly added store is included with no separate list to
    maintain.
  - **Trigger + cadence**: `src/hooks/useDriveBackup.js` pushes once immediately on connect
    (interactive, requesting consent) and silently every 15 minutes thereafter while the app is
    open and `connected` is true (persisted flag, same "reconnect silently on load" pattern as
    `useGoogleCalendar`) — no attempt to push on every write, which would be far more API calls
    than a personal backup needs.
  - **UI**: `DriveBackupButton.jsx` (mirrors `GoogleCalendarButton.jsx`'s icon-button styling),
    rendered in `LauncherView.jsx`'s header since there's no settings view yet (see below). A
    plain click connects (first time) or triggers an immediate backup (once connected); a
    right-click disconnects (revokes the OAuth grant, does not delete the Drive file or clear
    `lastBackupAt`) — same deliberately-harder-to-hit placement as Calendar's disconnect.
  - **Restore + export (implemented)**: `BackupsModal.jsx`, opened from an always-visible
    archive icon in the launcher header (shown even without `VITE_GOOGLE_CLIENT_ID`, since the
    file path doesn't need Google). Built primarily for the Cloudflare hosting move (§6.2, since
    shelved), where the new origin would start with empty IndexedDB and a fresh `deviceId`; still
    useful on its own for moving data between devices/browsers.
    - **Now (after the Drive archive)**: export to file, restore from file, copy to clipboard,
      paste to restore. Saving goes through `src/lib/saveFile.js`: the Android wrapper's native
      save picker when present, else a blob download. Copy/paste exists because other WebView
      wrappers (e.g. Native Alpha) can do neither downloads nor file picking, but the clipboard
      works everywhere. Ledger's own export (`downloadJSON` in `views/ledger/ui.jsx`) uses the
      same helper and has a "copy" link too.
    - Sources (originally): every device's Drive file (`listBackupFiles` in `driveBackup.js`, newest first,
      "this device" vs. `device <id prefix>`; the consent popup is shown if Drive isn't connected
      yet), or a local JSON file. Export writes the same snapshot to a downloaded file
      (`backupFile.js`), so moving data never depends on Google being configured.
    - Before replacing anything, a `ConfirmDialog` shows the source and per-store record counts
      (`summarizeSnapshot`). `restoreBackupSnapshot` (`backupSnapshot.js`) then clears and
      refills every restorable store inside **one readwrite transaction** — a bad record aborts
      the whole restore and leaves existing data untouched (explicitly aborted on the
      synchronous `put()` DataError path, which IndexedDB doesn't abort on its own). The page
      reloads afterwards since every hook holds its own in-memory copy.
    - Rebuildable caches (`gcalEvents`, `gcalMeta`, `weatherCache`) are never restored — they
      refill from source. Stores the snapshot lacks are left untouched. Snapshots newer than
      `SNAPSHOT_VERSION` or not shaped like a snapshot are rejected.
    - Device labels are still just the id prefix — there's no device naming.
- **Settings view**: doesn't exist yet. Needed for at least: default week hour target, GitHub
  sync configuration, theme (if made configurable at all).
- **Home/dashboard view (built)**: `LauncherView.jsx` is now the landing screen — an app
  launcher (task manager / countdowns / hours tiles), not a data dashboard. A richer dashboard
  (e.g. today's tasks + hours-this-week summary on the launcher itself) is a distinct,
  still-undesigned future step if wanted.
- **Start date / due date split (implemented)**: `Task.date` split into `startDate?` and
  `dueDate?` (§4). Tasks with a future `startDate` are hidden by default in Tasks and Matrix
  (they're not actionable yet), with a header icon toggle to reveal them —
  `src/components/ScheduledToggle.jsx` (hourglass/clock), sitting next to
  `CompletedToggle.jsx` (now a checkmark/circle) and shared via `useShowScheduled.js`, mirroring
  `useShowCompleted.js`. Calendar intentionally does NOT apply this filter — it shows a task on
  its `startDate` day and/or its `dueDate` day as two separate markers rather than a spanning
  bar (same-day tasks collapse into one "starts · due" marker); seeing what's scheduled on a
  given day is the point of a calendar. `SortSwitch` gained a "due" option (ascending, tasks
  without a `dueDate` sort last); there's deliberately no sort-by-start-date, since `startDate`
  is just the scheduled moment a task flips from inactive to active, not something worth
  ordering by.
  - **Still open**: due dates come in soft (self-imposed, "finish by Friday") and hard
    (external deadline) flavors — needs a way to mark which, e.g. `dueDateStrict: boolean`. Not
    designed further, not implemented.
  - **Resolved**: recurring templates generate a `startDate`, a `dueDate`, or both on the anchor
    task they instantiate, per `Template.recurring.dateField` (see "Recurring templates on the
    Calendar" above) — always the occurrence's own scheduled date on whichever field(s) are
    configured. **Still open**: an optional due-offset on the template (e.g. "+3 days") would
    cover cases like a weekly timesheet (instantiated Monday, due Friday) when `dateField` is
    "both".

- **Shortlist (implemented)**: a triage app over non-done tasks, all habits and all one-off
  templates — three buckets,
  `wont` / `could` / `want`, with `could` as the default. Deliberately a pure overlay (like Matrix
  over tasks): one IndexedDB row (`shortlist` store, `src/lib/shortlistRepo.js`) holding three
  ordered arrays of compound ids (`"task:<id>"` / `"habit:<id>"` / `"template:<id>"`) — same ordered-id-array shape as
  `dayplans`' `habitIds`/`taskIds`, so manual drag-reorder within a bucket is just an array
  position. No task/habit fields are duplicated; only which bucket an item is in and its rank
  within it.
  - **Self-heal on load** (`useShortlist.js`): any in-scope item (non-done, already-started task,
    any habit) missing from all three arrays is appended to `could` — this is how newly created
    tasks/habits get "imported" with no manual step. Any id no longer backed by a live in-scope
    item (task completed/deleted/not-yet-started, habit deleted) is dropped from whichever array
    holds it. Completed and not-yet-started tasks drop out of scope entirely rather than staying
    visible in whatever bucket they were last triaged into — a task with a future `startDate`
    isn't actionable yet (`taskDates.js`'s `isScheduled`), so it's excluded the same way a done
    task is, and re-enters `could` via self-heal once its start date arrives (any prior triage
    position isn't remembered).
  - **Movement is stepwise, not a direct jump**: buckets sit on a fixed line, `wont ← could →
    want`. Each row shows only the button(s) pointing toward a bucket that exists — `could` shows
    both ✕ (→ `wont`) and ✓ (→ `want`); `wont` shows only ✓ (→ `could`); `want` shows only ✕ (→
    `could`). A move appends the item to the end of the destination bucket.
  - **Completing a task**: a task row (not a habit row — habits have no `done` state) shows a
    `Checkbox` that calls `completeItem(id)`, the shortlist's thin wrapper around `useTasks`'
    `toggleTask`. Marking it done takes it out of scope immediately, so the same self-heal effect
    above drops it from its bucket on the next render rather than a bespoke removal path.
  - **Templates**: one-off templates (`recurring: null`) are in scope as their own item type;
    recurring templates are not, since their open anchor task is already in scope as a task.
    A template row has a ▶ run button instead of a checkbox: `runItem(id)` creates a real task
    from the template (same fields as the Templates view's "run") and inserts it into the
    template's own bucket directly after the template, so a template triaged as `want` yields a
    task already in `want`. The template stays where it is — it's reusable.
  - **Tags**: each task and template row shows its `TagChip`s (habits carry none). A bar below the tab switcher
    lists every tag present among the active bucket's rows, each with the same ✕/✓ buttons as a
    row — `moveTag(tagId, fromBucket, toBucket)` is the bulk sibling of `moveItem`, stepping every
    item in `fromBucket` carrying that tag to `toBucket` together, in their existing relative
    order. Bucket moves (single item or whole tag) are always button-driven; drag stays reserved
    for reordering position within a bucket, never for crossing buckets.
  - **Reset**: sets every item back to `could`, behind a confirm dialog (`ConfirmDialog.jsx`) since
    it touches everything at once and can't be undone. Ordering after reset is `[...could,
    ...want, ...wont]` — items already in `could` keep their relative position, since most of them
    aren't moving.
  - **Drag reorder**: pointer-events based (not native HTML5 drag-and-drop, which doesn't fire
    reliably on touch/Android — see §1 "Android-first"), implemented directly in
    `ShortlistView.jsx`. A drag handle tracks `pointermove`, compares the pointer's Y position
    against each row's midpoint to find the hover index, and live-reorders local state; the final
    order is persisted to `shortlistRepo` on `pointerup`.
  - **Not a Task Manager tab**: unlike Matrix/Templates/Tags (all lenses over the task+template
    store only), Shortlist also covers habits, so it's its own top-level launcher app rather than
    a 5th Task Manager tab.

- **Hours 2.0 (implemented)**: a ground-up redesign of Hours around
  *weeks* and *booking codes*, replacing the per-day `normalDayHours` flex balance. Still
  local-first (IndexedDB + Drive snapshot); since §6.2 "GitLab sync", the local stores are the working copy of the gitlab.com project.
  - **Projects and booking codes**: a project has **one or more booking codes**, e.g.
    Blenddata → `internal`; HQPack → `billable`, `unbillable`; Moving Intelligence →
    `billable`, `unbillable`. The booking code is what's booked and what the bank is kept
    per. **Decided: log against booking codes**, not bare projects. The clock-in/switch
    picker shows `project · code` chips (a project with one code shows just the project), since
    whether work is billable is known while doing it, not something to reconstruct on Friday.
  - **Three different numbers, deliberately kept apart**:
    - **Paid** (what I'm entitled to get paid for):
      - *Office time* is `out − in − 30m`. In/out is the office **arrival and departure**,
        recorded separately from logging (arrive 08:00, first log 08:20 → paid from 08:00).
        The 30m lunch is deducted however long the actual break was, but only if I took the
        office lunch break. That's a **per-day toggle** (default on), because a short visit,
        e.g. a morning at the office and the afternoon at home, may not include lunch.
      - *Home time* is **only logged work segments**. Breaks and untracked gaps don't count.
        This is on purpose, as motivation to keep home breaks short.
      - A day has **at most one office visit**. Paid = office span − 30m + logged work outside
        that span (the 30m only when the lunch toggle is on). A pure home day has no visit,
        so paid = logged. A pure office day is the span. A **mixed day** (office in the
        morning, home in the afternoon) is the same
        formula with no extra mode or flag.
    - **Logged**: the sum of work segments, per booking code. It says *where* time went.
      On office days it's usually below paid, and that's fine.
    - **Booked**: what goes into the employer's system. **40h/week**, 8h per workday, in
      **quarter hours**, per booking code (logged, paid, earned and the bank stay to the
      minute; only bookings are rounded, and the bank holds the leftover minutes). Weekends are never booked, but weekend work can be logged:
      it counts toward the week's paid and logged (and so lands in the bank). The week view
      lists a weekend day only when it has data or is today; the day view's arrows step
      through every day, and a weekend day has no leave toggle.
  - **Earned per code** (the bridge between paid and booked): the week's **gap**
    (`paid − logged`, mostly unlogged office time; it can be negative, e.g. a fully logged
    office day where the lunch deduction brings paid below logged) is attributed to codes in
    one of **two modes**, chosen per week at booking time:
    - *Proportional*: `earned[code] = logged[code] + gap × logged[code] / logged_week`.
    - *Single code*: the whole gap goes to one selected code (e.g. Blenddata internal).
      `earned[code] = logged[code] (+ gap for the selected code)`.

    - *Per day* (overrides the week's mode for that day): a day can send its own gap
      (`paid − logged` for that day) to a chosen code (`WorkDay.gapCodeId`, picked on the day
      view under the stats). Those minutes go straight to that code, and only the rest of the
      week's gap follows the week's mode. A day without one ("week default") follows the mode
      as before. Leave days are skipped. Changing it on a booked week changes earned, so the
      week gets the "changed since booked" flag like any other edit.

    Either way `Σ earned = paid`. The booking screen shows **both results side by side**
    (earned, proposed booking and bank-after per code) so the choice is made while seeing
    its effect. The chosen mode is stored with the booking, and the last-used mode and code
    become the default for next week.
  - **Bank, per booking code**: `bank[code] = opening[code] + Σ over booked weeks
    (earned[code] − booked[code])`. The total bank is the sum over codes (= Σ paid − Σ
    booked). A week only affects the bank once its booking is **confirmed**. Before that it
    shows as a projection. No cap or reset. The **opening balance** is entered by hand per
    code, copied from the system used today, as of the first week tracked in Hours 2.0.
    Worklog from before that week is ignored for the bank.
  - **Booking flow**: the app proposes, I edit, then confirm, and only confirming banks it.
    - *Proposal*: target per code = `earned[code] + bank[code]`, i.e. try to book what was
      earned plus what's owed from earlier weeks. Scale to the week's bookable total, round to
      quarter hours with largest remainder so it sums exactly (so each code's leftover
      minutes stay in its bank and get booked once they add up), then pack into 8h per day, preferring days
      where that code was actually logged. Whatever doesn't fit (rounding, or a total that's
      over or under 40h) stays in that code's bank automatically.
    - *Edit*: a days × codes grid; the selected cell has ±15m steppers and takes a typed
      value (`7:45`, `465m`, `7h45`, `7.75`), snapped to the nearest 15m. Each day must total 8h (0 on a leave
      day), and the week must total the bookable hours. The resulting per-code bank change is
      shown live.
    - *Confirm*: stores the lines, the gap mode, and the `earned` snapshot the bank math
      used. If a day in
      a booked week is edited later, the week gets a "changed since booked" flag with an
      option to re-confirm, so the bank never silently shifts under a booking I've already
      entered at work.
  - **Leave** (left open on purpose: whether leave also has to be *booked* is unknown, and the
    design supports both): a day can be marked
    `leave`. Either way it's **bank-neutral**. Without a leave code, bookable drops by 8h and
    paid adds 0. With a leave code, the day is booked 8h to it and paid gets 8h. So this can be
    decided later without affecting the bank. For now leave just reduces bookable, and
    switching to a leave code later only changes the booking proposal.
  - **Drill-down flow** (replaces the current single log view):
    1. **Weeks** (app root): total bank on top (tap for the per-code breakdown), then one row
       per week, newest first: `wk 39 · 22–26 sep   bookable 40h · paid 41h30 · +1h30
       [booked]`. Unbooked past weeks are flagged. The current week also shows what's left to
       break even. A **today strip** keeps arrive/leave and clock in/switch/out one tap away.
    2. **Week**: the same stats (plus logged), then a per-code table (logged · earned ·
       booked · diff · bank after), then the 5 workdays: `mon 22  office 08:00–17:05  8h35`,
       `tue 23  home  7h45 logged`, `wed 24  office+home  …`, `fri 26  leave`. Also the entry
       point to the booking grid.
    3. **Day**: office in/out and paid, logged per code, the unlogged gap (paid − logged), and
       the segment list (the existing editor), plus live controls when it's today.
  - **Data model sketch**:
    ```ts
    interface Project { id; name; color }                // unchanged
    interface BookingCode {                              // new `bookingcodes` store
      id: string;
      projectId: string;
      name: string;             // "billable", "unbillable", "internal"
      code?: string;            // the employer system's actual code, for reference
      archived?: boolean;
    }
    interface WorkDay {                                  // evolves WorkLogEntry, `worklog` store
      date: string;
      officeIn?: string | null;  // "HH:MM", office arrival (not "leave", to avoid clashing
      officeOut?: string | null; //  with leave days)
      officeLunch?: boolean;     // deduct the 30m office lunch; default true when officeIn set
      dayOff?: "leave" | null;
      segments: { start: string; end: string | null; codeId: string | null }[]; // null = break
    }
    interface WeekBooking {                              // new `bookings` store, key weekStart
      weekStart: string;                                 // Monday ISO
      lines: { date: string; codeId: string; minutes: number }[]; // whole minutes
      gapMode: { kind: "proportional" } | { kind: "single"; codeId: string };
      earned: Record<string, number>;                    // codeId -> minutes, at confirm time
      confirmedAt: number | null;                        // null = draft
    }
    // Settings: bookable/week (40h), office lunch length (30m), last-used gapMode,
    //           opening bank { weekStart, perCode: Record<codeId, minutes> }.
    ```
    Migration: each existing project gets one default booking code, and segments'
    `projectId` maps to that code. Old entries become home days (no office visit).
    `normalDayHours` and the per-day balance go away.
  - **As built** (shipped as one change instead of the five planned PRs, with the tests
    running in CI):
    - **Pure domain module** `src/lib/hours2/`: `week.js` (Monday-keyed weeks, ISO week
      numbers, fixed month names since newer ICU renders en-GB September as "sept"), `day.js`
      (paid/logged/office math, day status), `earned.js` (both gap modes, largest-remainder
      `apportion`), `booking.js` (proposal, validation), `bank.js` (per-code bank, stale
      check), `summary.js` (week summary, settings defaults), `migrate.js` (v12 transform).
      All unit tested (`*.test.js` next to each), plus `dbMigration.test.js`, which runs the
      real v11→v12 upgrade and a v1-backup restore against `fake-indexeddb`.
    - **DB v12 + backup v2** as planned: `migrateHoursRecords` runs in `upgrade()` and in
      `upgradeSnapshot()` (restore path). Deterministic `code-<projectId>` ids. Checked
      against a real backup: every day's logged minutes were identical before and after.
    - **Views** in `src/views/hours/` (`WeeksView`, `WeekView`, `DayView`, `BookingView`,
      `BankView`, `TodayPanel`, shared `ui.jsx`/`codes.js`/`model.js`). `HoursApp` holds
      the route stack. Switching tabs keeps the stack, and tapping the active weeks tab
      again goes back to the root. `ProjectsView` gained the codes editor. A new project
      starts with one `default` code, and a code referenced by any segment, booking or the
      opening balance can only be archived.
    - **Deviations from the draft**: the two gap modes are stacked cards (each with earned
      / book / bank-after per code), not side by side, which fits a phone. Booking drafts
      aren't persisted: the grid lives in component state until confirm, so
      `WeekBooking.confirmedAt` is always set. Clock in also resumes after clocking out
      (appends a segment), which is how a mixed day's home part gets logged. The old
      `manifest.hours.normalDayHours` `localStorage` key is simply no longer read.
    - **Stale weeks**: a confirmed week whose recomputed earned differs from its snapshot
      shows "changed since booked". Its bank column keeps using the snapshot, with a note
      showing the old vs new earned, until it's re-confirmed.
  - **Still open**:
    1. Leave: whether it also has to be booked. The design works either way (see above), so
       it stays open until that's known.
- **Hours notes (implemented)**: quick free-text notes while logging, so context no longer
  needs a Work task or a dedicated project. They exist mainly for **booking**: which code
  the hours are actually booked on is often decided after the fact, and the notes are what
  that decision is made from.
  - **Data**: optional `note` on `WorkDay` and on `WorkSegment`. Stored trimmed; an empty
    note removes the field (`withNote` in `lib/hours2/day.js`). The Hours math (paid,
    logged, earned, bank, staleness) never reads notes, so editing a note on a booked week
    doesn't flag it. No DB migration — optional fields on existing rows. A day holding only
    a note is still stored (`shouldKeepDay`), but counts as "empty" for day status.
  - **Writing** (`useHours`: `setDayNote`, `setSegmentNote`; `clockOut` / `switchSegment`
    still accept a closing note, but the UI no longer sends one): a tap-to-edit note under the running segment in the
    today panel (switch and clock out don't ask for a note on the segment that's ending —
    it's already written while running; the new segment gets its own note, see "no code
    yet" below); a day note at the bottom of the today panel; and in the
    day view a "day note" section, tap-to-edit notes under each segment, and a note field per
    segment in edit mode. Starting/stopping from Work tasks doesn't prompt.
  - **Reading**: in booking, tapping a cell or a day header shows that day's whole log under
    the grid (day note, every segment with code, task and note — all codes, since the point
    is spotting time logged on one code that belongs on another); day headers with notes get
    a dot. The week view lists the week's notes above "book week". Components in
    `src/views/hours/notes.jsx`.
  - **Logging on notes only ("no code yet")**: switching between a few things during the
    day shouldn't force picking a code each time. A segment can be work with no code yet —
    stored `{ codeId: null, unassigned: true }` (UI pick value `NO_CODE`, helpers
    `isUnassigned` / `isWorkSegment` / `withPick` in `lib/hours2/day.js`). It counts as
    **paid** like any work but isn't **logged** on a code, so until assigned it sits in the
    day's gap. No migration — old rows never have the flag.
    - **Clock in / switch** take a note for the *new* segment plus one-tap chips of recently
      used notes (`recentNotes`: work segments, newest first, unique case-insensitively, the
      running one left out). Reusing a note also picks the code it was last on (or "no code
      yet") unless a code is already picked. Typing or reusing a note without picking a code
      logs on "no code yet"; with neither, confirm stays disabled as before.
    - **End of day**: the day view's "to assign" section groups no-code work by note
      (`unassignedGroups`) and puts a whole group on a code in one tap (`assignSegments`,
      `useHours.assignCode`); single segments can be changed in the editor. The today panel
      and week view show how much is still without a code.
    - **Booking** refuses to confirm a week with no-code time on any day (like a day left
      running), so it never silently falls into the gap split.

- **Work tasks (implemented)**: a separate launcher app for work, with different needs from
  the personal Task manager. Local-first (IndexedDB + Drive snapshot), not synced (§6.2 covers
  Hours, Task manager and Ledger).
  - **A fork, not a mode** (as the superseded Cloudflare plan in §6.2 decided): its own app (`WorkTasksApp`), stores, hooks and
    views. Shared with the personal apps: only primitives (`Checkbox`, `TagChip`,
    `ColorPicker`, `Segmented`, `ConfirmDialog`, theme, date helpers). It also reuses Hours'
    UI kit (`views/hours/ui.jsx`) and code-label helpers (`views/hours/codes.js`), because
    it shows Hours booking codes. Its own tags (`workTags`). No templates, recurrence or
    Shortlist.
  - **Projects are their own entity**, not Hours' `projects`: Hours projects are
    clients/employers used for booking, while work projects are finer-grained (e.g. "MDS"). A
    work project optionally links to one Hours **booking code** (MDS → Blenddata ·
    internal). It links to a code rather than a project because the code is what's clocked;
    the code implies the project. Several work projects may share a code. A link to an
    archived code is kept and shown as archived. Project status active / on-hold / done, plus
    archive. A project with tasks can only be archived, never deleted.
  - **Status** replaces the `done` boolean: `todo` · `doing` · `waiting` · `done` · `dropped`.
    No separate backlog: `startDate` already hides not-yet-relevant work, and low priority
    covers "someday". `waiting` covers blocked-on-someone *and* awaiting review/sign-off, with a
    free-text `waitingOn` and a days-waiting counter. `dropped` (decided not to do it) is
    kept apart from `done` so the Log only shows finished work. The row checkbox toggles
    todo ↔ done; every other status change goes through the edit sheet.
  - **Priority**: high / medium / low (default medium). Due dates already cover urgency at
    work, so there's no urgent/important quadrant. The left-edge stripe is amber / muted amber
    / dim.
  - **Effort**: an estimate in minutes, set in 30m steps with ± steppers (the same step as
    Hours bookings). It's summed per project and for "due this week", and shown against actual
    time (below).
  - **Dates**: `startDate` / `dueDate` with the personal tasks' meaning. `hardDeadline` marks a
    fixed external deadline; overdue hard deadlines get a stronger style.
  - **Completed tasks are never auto-purged** (unlike personal tasks' 30 days): the Log view
    is the point of keeping them.
  - **Views** (bottom tab bar):
    1. **Now** (default): the working strip, then *doing*, *overdue*, *due in 7 days*, *high
       priority*, then *waiting* (oldest first, `[005]`-style days-waiting counter). A header
       line shows the effort due this week and the inbox count (open tasks with no project).
       Tasks with a future `startDate` are hidden, except ones already in progress.
    2. **Projects**: a project list (open count, estimated effort left, actual time), with a
       drill-down to one project's tasks grouped by status. Also the project editor (name,
       color, code link, status, archive) and work tag management.
    3. **Board**: a status switch (todo / doing / waiting / done / dropped) instead of side-by-side
       columns, which don't fit a phone. It has project and tag filters.
    4. **Log**: done tasks grouped by ISO week (newest first) and project, with actual time —
       for standups and weekly reviews.
  - **Start working from a task** (Hours integration) — **removed** when Hours became
    read-only (§6.2 "Hours with Claude"): ▶/■, the working strip and the code-pick sheet are
    gone; per-task actual time from segments carrying `taskId` still shows. As it was:
    - ▶ on a task clocks in on its project's linked code **now**, stamping the new Hours
      segment with `taskId`. It uses Hours' own `clockIn`, so it closes any open segment
      (acts as a switch). If the project has no code, or the task has no project, a code
      picker opens, with an option to remember the choice on the project. Starting a
      `todo`/`waiting` task sets it to `doing`.
    - A **working strip** at the top of Now shows the running segment
      (`▶ MDS · fix ingest · since 09:12 · 42m`) with stop (Hours `clockOut`). A running
      segment without a task (clocked in from Hours) shows just the code.
    - Marking the running task done (or dropped) also clocks out.
    - ▶ works on weekends too: Hours counts weekend time toward paid/the bank.
    - **Actual time per task** is derived at render time (`actualByTask`) from segments
      carrying the task's id; nothing is stored on the task. Segments without a code (breaks)
      never count.
    - Hours shows the task title next to a segment in the Day view and on the today strip.
      Switching a segment to a break in the Day editor drops its `taskId`.
    - `taskId` is an optional extra field on a segment: no migration, and the Hours math
      (`day.js`) only reads `codeId`, so paid/logged/booked are untouched.
    - Both apps keep their own copy of the worklog in memory and write it to IndexedDB. Only
      one app is ever open, and each reloads on open, so there's no locking.
  - **Storage**: DB v13 adds `workTasks`, `workProjects`, `workTags` (plain `ensureStore`, no
    migration). The backup snapshot dumps every store, so they're included with no snapshot
    version bump. An older backup without them leaves them untouched on restore.
  - **Code**: pure logic in `src/lib/worktasks/` (`model.js` status/effort rules, `select.js`
    Now sections and sorting, `time.js` actual time and the running task, `log.js` weekly
    grouping), each with `*.test.js`. Repos `workTasksRepo.js` / `workProjectsRepo.js` /
    `workTagsRepo.js`, hooks `useWorkTasks` / `useWorkProjects` / `useWorkTags`, views in
    `src/views/work/`.
  - **Later / not built**: a weekly-review prompt (stale waiting items, idle projects);
    exporting the Log; templates/recurrence, only if work needs them.

- **Ledger (implemented)**: personal accounting on the phone, replacing a monthly `.ods`
  spreadsheet (sheets: Assets, Debts, Income & Expenses with an EXPECTED section, one sheet per
  debt). Local-first like the other personal apps.
  - **Granularity: the bank's category totals, not transactions.** Every transaction is
    already categorized in the banking app, which then shows per-category totals for the month.
    Re-entering transactions here would be duplicate work, so a month holds one amount per
    **line**. A line is one of the bank's categories, kept 1:1 with the bank's names, with an
    optional `source` to split a category the way the old sheet did ("Verzekering · Camper
    ver."). Lines can be added at any time, inline from the month view. The bank's own net
    total for a month (`FinMonth.bankNet`) can be entered too, for months with no category
    breakdown (historic net totals) and as a cross-check.
  - **Amounts** are integer cents, signed as the bank shows them. Typing an unsigned amount
    on an expense line means an expense; an explicit `+` is a refund. Dutch and English number
    formats are both accepted (`money.js`).
  - **Assets**: accounts (type, available yes/no, earmark) with one balance snapshot per
    account per month, so net worth has history (the sheet overwrote balances). An account
    without a snapshot for a month carries its latest one forward. Accounts not checked in 35
    days get a `stale` badge.
  - **Expected income & expenses** replace the sheet's typed-out future columns. A line's
    expected amount for a month is: 0 if its status is `dropped` or it's archived; else a per-month override if
    there is one; else minus the payments of debts linked to it; else the sum of its rules
    (`amount` every 1/2/3/4/6/12 months from `from`, optionally `until`). Status
    fixed/estimate/buffer/dropped carries over the sheet's labels. The old "Maandelijks" sheet
    was an outdated prognosis and was dropped.
  - **Debts feed the forecast.** The sheet's expected section had no rows for debt payments
    (e.g. the chalet loan's ~€574/mo from Aug '27). Now each debt's schedule is part of the
    forecast: as its own expense row, or, if the bank books the payments on a category, on
    that line (`FinDebt.lineId`) so they aren't counted twice.
  - **Debt engine** (`debt.js`, pure): one schedule from the latest balance check, month by
    month. `duo`: interest compounds monthly, nothing due before the first payment month, then
    the statutory annuity over the term (fixed at the first payment), capped by draagkracht
    (4% × (assessment income − exempt income) / 12); what's left after the last payment month
    is forgiven. `annuity`: recalculated each month over the months left, so an overpayment
    lowers later payments instead of shortening the term (the sheet's `MAX(agreed, actual)`
    model). `fixed`: a fixed amount. `graceInterest: "simple"` accrues interest on the
    principal during grace and adds it at the first payment (the chalet loan's contract).
    Recorded actual payments replace the scheduled one for their month. A what-if (extra per
    month, one-off payment) shows interest saved and the new end. Tests reproduce the old
    sheet's figures (chalet €574,13 first payment, DUO €8,16 draagkracht payment and
    €6.728,60 remaining interest). Unlike the sheet, remaining interest includes the chalet's
    €2.000 grace-year interest, and the chalet balance is derived rather than typed in.
  - **Views** (bottom tab bar):
    1. **Now**: net worth (assets − debts), available and earmarked money, a "close <month>"
       button for the next unclosed month, accounts (tap to edit), debts, the next 3 months'
       expected net and available balance, and Ledger-only export/import.
    2. **Months**: every recorded month with its net, newest first, plus "+ month" to backfill
       history. A month opens the **month view**, which is also the monthly close: end-of-month
       balances, the bank's net, the actual per line with its expected amount next to it, debt
       payments, then a summary: actual vs expected, the balance change across all accounts,
       and the **unexplained** part, plus lines vs the bank's net.
       **Payment accounts**: the lines are booked from the `checking` accounts (both banks'
       payment accounts; Rabobank's transactions go on the bank's categories by hand), and a
       payment account's balance change is the net the bank reports for it, transfers
       included. So unexplained = change of the payment accounts − net of the lines: a savings
       transfer is a line of its own ("Sparen") that lowers the payment account, while the
       savings accounts and piggy banks, which only show balances, are left out. Without any
       `checking` account every account counts. Each payment account's net is derived from
       its balances and shown on its row, to check against the bank app; the typed bank net
       is only needed for months without balances. "close" stamps `closedAt` and logs a `$ closed …` line. Every field saves
       on its own, so history can be corrected the same way.
       **Unchecked values**: each balance and line has a toggle to mark its value as assumed
       rather than looked up — an account without easy access, and the expenses that should
       have been taken from it. Marking one with nothing entered fills in the carried balance
       or the line's expected amount, which can then be corrected. Unchecked values count in
       every total (net worth, actual net, the month's figures) but are left out of the
       reconciliation: unexplained = change of the checked payment accounts − net of the checked
       lines, and lines vs bank net uses the checked lines only. An unchecked balance is not a
       check for the `stale` badge, and a carried unchecked balance stays flagged. The month's
       header, the close log, Months (badge) and Now's accounts show what's still unchecked;
       tapping the toggle again marks the value as verified. When an account is checked again
       after unchecked months, any error in the assumptions shows up in that month's
       unexplained.
    3. **Plan**: next month's expected per line (tap → line editor with rules, one-off months
       and its actuals history), and the forecast of available money over 1/3/5/10 years, with
       the lowest point. A forecast month expands into its per-line breakdown.
    4. **Debts**: totals, then each debt (owed, next payment, rate-ends badge within 90 days
       of `rateValidUntil`). A debt opens its prognosis: owed, statutory/draagkracht amounts,
       still to pay, payoff or forgiven, balance checks, what-if, and the schedule by year.
  - **Hide amounts**: an eye toggle on Now masks every amount (`€ •••`) app-wide, for using it
    with someone looking.
  - **Storage**: DB v14 adds `finAccounts`, `finBalances`, `finLines`, `finActuals`,
    `finMonths`, `finDebts` (plain `ensureStore`, no migration). They're in the Drive/file
    backup automatically. Ledger also has its own export/import (`io.js`): a `manifest-ledger`
    JSON file that replaces only the Ledger stores. That's how the old spreadsheet's history
    was brought in (converted once outside the repo, so no financial data is committed).
  - **Code**: pure logic in `src/lib/ledger/` (`money.js`, `month.js`, `debt.js`, `plan.js`
    expected amounts and forecast, `summary.js` balances/month totals/reconciliation, `io.js`),
    each with `*.test.js`. Repo `ledgerRepo.js`, hook `useLedger`, views in
    `src/views/ledger/`, app `LedgerApp.jsx`.
  - **Later / not built**: charts (net worth and forecast lines); importing a bank CSV export
    to fill a month's category totals; scenarios (comparing alternative plans); linking debt
    key dates into Countdowns.

- **Hobbies (implemented)**: an entertainment / hobby project tracker — the manga being read,
  the hobby code projects and their planned features, ideas for new projects, the book series
  queued for after. Deliberately loose: nothing here is an obligation, so there are no dates,
  priorities or estimates. Local-first like the other personal apps.
  - **One entity, `Pursuit`**, with a free-text `kind` (suggested from kinds already used, most
    used first, then a few defaults) rather than per-kind fields. Progress is a free-text
    `where` ("ch 87", "book 2, halfway") — no counters.
  - **Items** live inside the pursuit (an ordered array, like Work tasks' `checklist`): planned
    work / features for a project, or the books of a series — a series is one entry with its
    books as items, not one entry per book. Item status todo · doing · done · dropped; the
    checkbox toggles todo ↔ done, tapping an item edits its title, status, note and order. Rows
    show a `done/total` tally (dropped items don't count) and the current item (first doing,
    else first todo: `▸ hobbies app` / `next: The Way of Kings`).
  - **Status** idea · queued · active · paused · done · dropped. `startedAt` is stamped the first
    time it goes active and kept through pauses; `finishedAt` is set only while done/dropped.
    Any status change moves the record to the end of its new list (`rank`). Several things can
    be active at once (reading and coding).
  - **Views** (bottom tab bar):
    1. **Now** (default): active, then paused (dimmed), each with pause/resume; a footer points
       at the head of the queue.
    2. **Next**: the queue in manual order — drag the grip (same pointer-capture pattern as
       Shortlist); ▶ starts one.
    3. **Ideas**: newest first, with a quick-add line; each row can be queued or started.
    4. **Done**: done and dropped, latest finish first, with the finish date.
    Everything else (status, where, kind, items, link, notes, delete) is in the edit sheet.
  - **Storage**: DB v15 adds `pursuits` (plain `ensureStore`, no migration); it's in the
    Drive/file backup automatically.
  - **Code**: pure logic in `src/lib/hobbies/model.js` (status/timestamps, ranks and per-tab
    order, item helpers, tally) with `model.test.js`. Repo `pursuitsRepo.js`, hook
    `usePursuits`, views in `src/views/hobbies/`, app `HobbiesApp.jsx`.
  - **Later / not built**: tags or filtering by kind; a counter for progress if free text ever
    feels too loose; linking a code project to its repo's issues.

- **PR previews (implemented)**: every open same-repo PR is deployed next to the real app, and
  the launcher's branch icon switches between them.
  - **Hosting**: Pages takes one whole site per deploy, so `deploy.yml` rebuilds everything on
    each run: main at the root, then `.github/scripts/build-previews.sh` builds each open PR's
    head into `preview/pr-<n>/` and writes `versions.json` (main + each preview that built) for
    the picker. It runs on push to main and on `pull_request_target` (opened / reopened /
    synchronize / closed), so a closed or merged PR's preview just isn't rebuilt. That trigger
    runs on main (the `github-pages` environment only accepts main), using main's copy of the
    workflow and script. Forks are skipped. A PR that fails to build is left out with a
    warning, so it never blocks main's deploy. Tests aren't rerun for previews; `ci.yml`
    already runs them.
  - **Same origin, separate data**: every build shares the Pages origin, so IndexedDB and
    localStorage are shared too. A preview that bumped `DB_VERSION` would otherwise upgrade the
    real database and lock main out (`VersionError`). `src/lib/channel.js` (`VITE_CHANNEL`,
    `pr-<n>` in previews, unset = main) gives previews their own database (`manifest@pr-<n>`)
    and suffixes `usePersistentState` keys with `@pr-<n>`. Main's names are unchanged. The
    picker's "copy from main" fills the preview from the real database (opened without a
    version, read-only, closed straight away, then the normal restore path); "start empty"
    deletes the preview's database. Data never flows preview → main.
  - **Drive backup is off in previews**: they share the device's `deviceId`, so a preview push
    would overwrite the real backup. `useDriveBackup` reports Drive as unconfigured there, and
    `pushBackupSnapshot` refuses as a backstop. File export/restore still works.
  - **Service worker**: main's worker scope covers `preview/`, and its SPA fallback would serve
    main's `index.html` for a preview URL, so main's build sets
    `navigateFallbackDenylist: [/\/preview\//]`. Each preview registers its own narrower-scoped
    worker (so its update prompt works) and its own manifest name (`Manifest (pr-<n>)`).
  - **UI**: `PreviewBand` (amber strip, "PREVIEW #n · branch · own data") on every preview
    screen; `VersionsModal` from the launcher header.

- **Android wrapper (implemented)**: `android/` is a single-activity app (plain Java, no
  AndroidX, ~15 KB APK — sized for Android Go) holding one full-screen WebView. See
  `android/README.md` for install and signing.
  - **Why not just the installed PWA**: that needs a browser on the phone, and the point is not
    to have one. A Trusted Web Activity needs Chrome too. Generic wrappers (Native Alpha) work
    but double as a browser and can't save exports.
  - **Live site, not bundled**: it loads `https://arcanelean.github.io/manifest/` (overridable
    with `-PmanifestUrl`), so updates still flow through Pages and the PWA's own service worker
    (offline cache + update prompt). A new APK is only needed when the wrapper itself changes.
  - **Locked navigation**: only `https` URLs under the start URL load (main and PR previews).
    Other web links are copied to the clipboard with a toast instead of opened; `mailto:`/`tel:`
    go to their apps; anything else is dropped.
  - **Native bridge**: `window.ManifestNative.saveFile(id, filename, mime, text)` opens Android's
    "save to…" picker (`ACTION_CREATE_DOCUMENT`) and answers through
    `window.__manifestNativeSaveResult(id, ok, message)` (empty message + not ok = cancelled).
    It refuses if the current page isn't on the allowed site. File inputs get
    `ACTION_OPEN_DOCUMENT` through `onShowFileChooser`.
  - **System bars**: targeting SDK 35 makes Android 15+ draw the app edge to edge, under the
    status and navigation bars. From Android 11 the activity opts into that on every version
    and pads the WebView by the system-bar, cutout and keyboard insets, so the page never sits
    under the bars. The padding shows the background colour. The page itself needs no
    `safe-area-inset` handling.
  - **Data is per app**: the wrapper's IndexedDB is its own, separate from any browser or other
    wrapper — moving in means export (or copy) there, then restore (or paste) here.
  - **Build**: `.github/workflows/android.yml` builds on changes under `android/` and, on main
    with the signing secrets set, publishes `manifest-1.<run>.apk` as a GitHub release.
    `versionCode` is the run number, so each release installs over the last.

### Planner

The archived Day Planner (day shapes, blocks, opt-in task lists) was too rigid for how days
actually go. Planning now happens in conversation with Claude (the evening check-in, see
`planner/README.md` in the data project), and Claude writes each day as a free-form markdown
note, `planner/days/YYYY-MM-DD.md`. The Planner app is how the owner carries that plan through
the day on the phone:

- **Day** (default: today, following midnight): the note rendered, first `# heading` as title
  (minus a leading date, which the header shows anyway), with ‹ › to step through dates and a
  pencil to edit the whole note as text. A day without a note offers "write a plan".
- **Days**: every note, today and ahead first, then the past, with ticked/total.
- **Reading** (`lib/planner/note.js`): a small markdown subset (headings, lists with wrapped and
  nested items, `- [ ]`/`- [x]` checkboxes, paragraphs, quotes, `---`, simple tables, inline
  bold/italic/code/strike/links); anything else is plain text, so unusual days can be written
  however suits them. An item starting with a time (`09:30`, `~21:15`, `15:30–16:30`) gets a
  time column, and today's item whose time it is now is highlighted.
- **Ticking** changes only the `[ ]`/`[x]` of that one line, on the note as it is in the database
  at that moment; if the line changed meanwhile (a sync), it's found again by its content, or the
  tick is refused with a hint. Every other byte of Claude's text is kept.
- **Linked tasks**: a line ending in `<!-- task:<id> -->` (hidden when shown) completes that task
  in the Task manager when ticked and reopens it when unticked, through `useTasks().toggleTask`,
  so a recurring task gets its next occurrence as usual. Claude ticks the line when it marks a
  linked task done itself.
- The conventions are in the app-owned `planner/days/README.md` for Claude.

## 8. Suggested build order for Claude Code

1. Scaffold PWA shell: manifest, service worker, IndexedDB wrapper, shared theme tokens.
2. Pull shared data model + helpers (§4) into one module; migrate prototype view logic in,
   view by view, replacing local seed data with real IndexedDB reads.
3. Build the navigation shell (resolves the open item in §7) and decide view priority/order.
4. Wire cross-view relationships that are currently "lens over the same data" only in
   principle: Matrix and Calendar both need to read the *same* task records the Tasks view
   writes, not copies.
5. ~~GitHub sync: serverless proxy + conflict strategy~~ — superseded by Drive backup (§6.1)
   for personal data. Hours, Task manager and Ledger sync with a gitlab.com project instead (§6.2 "GitLab sync").
6. Settings + home view, once the rest is stable enough to know what belongs there.
