# Manifest Task manager data

The owner's personal tasks from the **Task manager** app of Manifest. Claude may read them to answer
questions ("what's due this week?", "what's on my plate for home?") and edit them when asked ("add
…", "mark … done", "move … to Friday"). See the project's root `README.md` for how syncing works.

> This README is written by the Manifest app and overwritten on every app update. Don't edit it here.

## Files

| File | What | Keyed by |
|---|---|---|
| `tasks/tasks.json` | Tasks, open and completed (completed ones are deleted by the app 30 days after completion) | task `id` |
| `tasks/tags.json` | Tags (a task's `tags` are tag ids) | tag `id` |
| `tasks/templates.json` | Task templates: one-off (reusable blueprints) and recurring | template `id` |

There is no summary file: read the tasks directly, and resolve tag ids through `tags.json`.

### A task (`tasks/tasks.json` → `"<id>": { ... }`)

```json
{
  "id": "0b6c1f0e-7f39-4a0e-9a57-3f3c3b2f9d11",
  "text": "Call the plumber about the boiler",
  "done": false,
  "urgent": true,
  "important": true,
  "tags": ["<tag id from tags.json>"],
  "startDate": null,
  "dueDate": "2026-12-14",
  "templateId": null,
  "createdAt": 1765400000000,
  "completedAt": null,
  "estimate": { "min": 15, "max": 30 },
  "after": [],
  "when": null
}
```

- `text`: the task, non-empty.
- `urgent` / `important` (both required, true/false) place it in a quadrant:
  urgent + important = **do now**, important only = **schedule**, urgent only = **delegate**,
  neither = **drop**. When asked to add a task without a priority, use `urgent: false,
  important: true` (schedule) unless the wording makes it clear.
- `startDate` (`"YYYY-MM-DD"` or null): the task is hidden in the app's default view until that
  day. `dueDate` (`"YYYY-MM-DD"` or null): when it should be done by.
- `tags`: a list of tag ids (can be empty). Use existing tags; create a new tag only when asked.
- `templateId`: set when the task is the current occurrence of a recurring template (see below),
  otherwise null.
- `createdAt` / `completedAt`: Unix timestamps in **milliseconds**. `completedAt` is null while
  the task is open.
- `done`: true when completed. A task is *overdue* when it's open and its `dueDate` is before today.

#### Planning fields (optional)

The owner plans days with Claude (see `planner/README.md`). These fields are for that; the app
keeps them when a task is edited on the phone but has no screen for them. Leave them out, or set
them to null, when they're unknown.

- `estimate`: `{ "min": 15, "max": 45 }`, how long the task takes, in whole minutes (`min` ≤
  `max`). A range on purpose: "somewhere between 15 and 45 minutes" is the honest answer for most
  tasks. Set it when the owner says how long something takes, or agrees with a guess.
- `estimatedMinutes`: the app's older single estimate, set from its edit screen. When both are
  there, `estimate` wins; otherwise read `estimatedMinutes: n` as `{ min: n, max: n }`.
- `after`: a list of task ids that should be done first ("request a new ID card" after "make ID
  photos"). The ids must be of tasks in this file.
- `when`: `"morning"`, `"day"` or `"evening"`, when the task can only or best be done then
  (needs daylight, needs shops open, only after the kids sleep). Null for any time.

### A tag (`tasks/tags.json`)

`{ "id": "…", "name": "home", "color": "#6b8fb5" }`. `color` is one of the app's palette:
`#6b8fb5` steel blue, `#a78bc4` lavender, `#c47b8b` dusty rose, `#5fa8a0` teal, `#c4a05f` ochre,
`#8b9dc4` periwinkle, `#c48b5f` terracotta, `#7fb37a` moss green.

### A template (`tasks/templates.json`)

```json
{
  "id": "…",
  "text": "Put out the bins",
  "urgent": false,
  "important": true,
  "tags": [],
  "recurring": { "type": "weekly", "days": [0, 3], "dateField": "due" }
}
```

- `recurring: null` is a **one-off template**: a blueprint the owner can turn into a task with one
  tap. It isn't a task itself.
- A **recurring template** has `recurring` set to one of:
  `{ "type": "daily" }`,
  `{ "type": "weekly", "days": [0, …] }` (0 = Monday … 6 = Sunday, at least one), or
  `{ "type": "monthly", "day": 15 }` (day of the month, 1–31, clamped to the month's length).
  `dateField` (`"due"` default, `"start"` or `"both"`) says which date an occurrence gets.
- A recurring template always has exactly **one open task** with its `templateId`: the current
  occurrence ("anchor"). The app creates the next one when that one is completed.

## What Claude does

- **Add a task**: a new entry in `tasks.json` with a fresh UUID v4 as both key and `id`, every field
  above present, `done: false`, `templateId: null`, `createdAt` = now (ms), `completedAt: null`.
- **Complete a task**: `done: true` and `completedAt` = now (ms). Un-complete: `done: false`,
  `completedAt: null`.
- **Complete or skip an occurrence of a recurring task** (`templateId` set): just complete it as
  above. **Don't create the next occurrence yourself** — the phone does that on its next sync, dated
  after the completed one. Don't delete an open occurrence (the app would recreate it).
- **Change** text, priority, dates or tags by editing those fields only; keep `id`, `createdAt`
  and the rest as they are.
- **Delete** a task (only when asked to delete, not to complete): remove its entry.
- **Templates**: add or edit them when asked. A new recurring template needs no task: the phone
  creates its first occurrence on its next sync. Editing a template doesn't change its current
  open occurrence; change that task too if the owner wants it to follow.
- **Tags**: deleting a tag doesn't remove it from tasks (the app ignores unknown tag ids), so when
  asked to delete one, also take its id out of the tasks and templates that use it.
- Commit with a message that says what changed: `tasks: add "call the plumber"`,
  `tasks: complete 3, move "dentist" to 2026-12-18`.
- When answering questions, give dates as weekdays and dates ("Mon 14 Dec"), group by quadrant or
  tag when that helps, and mention overdue tasks first.

### Never

- Edit this README or change ids.
- Change tasks the owner didn't ask about (no tidying up, no re-prioritizing on your own).
- Mark a task done without being told it's done.
