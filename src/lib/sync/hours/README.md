# Manifest Hours data

This folder holds the work-hours data of the **Manifest** app (the "Hours" app on the owner's
phone). It is the single source of truth: the phone syncs with it, and Claude on the work laptop
reads and writes it through the GitLab connector. The project's other folders (`tasks/`, `ledger/`)
are the owner's personal apps, with READMEs of their own: an end-of-day timeline never touches them.
See the project's root `README.md` for how syncing works.

> This README is written by the Manifest app and overwritten on every app update. Don't edit it here.

## Files

| File | What | Who writes it |
|---|---|---|
| `hours/worklog/YYYY-MM.json` | One file per month: each day's office visit, logged segments and notes, keyed by date | app **and Claude** (timeline) |
| `hours/codes.json` | Booking codes, keyed by id | app only |
| `hours/projects.json` | Projects (each code belongs to one), keyed by id | app only |
| `hours/bookings.json` | Confirmed weekly bookings, keyed by the week's Monday | app only |
| `hours/settings.json` | Bookable minutes per week, lunch length, opening bank | app only |
| `hours/summary.json` | **Read this for numbers**: bank per code, last 6 weeks with status, paid/logged/no-code minutes per week and day, and every code with its label | app only, regenerated on every sync |

All JSON is written with sorted keys and 2-space indents. Times are local `"HH:MM"`, dates `"YYYY-MM-DD"`,
durations whole minutes.

### A day (`hours/worklog/YYYY-MM.json` → `"2026-12-10": { ... }`)

```json
{
  "date": "2026-12-10",
  "officeIn": "08:05",
  "officeOut": "16:40",
  "officeLunch": true,
  "dayOff": null,
  "note": "day note",
  "segments": [
    { "start": "08:20", "end": "10:00", "codeId": "<id from codes.json>", "note": "HQPack: sprint planning" },
    { "start": "10:00", "end": "10:15", "codeId": null },
    { "start": "10:15", "end": "12:30", "codeId": null, "unassigned": true, "note": "data pipeline debugging" }
  ],
  "timeline": { "by": "claude", "at": "2026-12-10T17:45:00+01:00", "summary": "...", "before": { "segments": [], "note": null } }
}
```

- `officeIn` / `officeOut`: arrival at and departure from the office (null or absent on a home day).
  `officeLunch` false means no 30-minute lunch deduction that day.
- `dayOff`: `"leave"` for a day of leave, otherwise null/absent.
- `gapCodeId` (optional): the code this day's unlogged time goes to. Leave it as it is.
- Segment kinds:
  - **work on a code**: `codeId` set to an id from `codes.json`
  - **work, no code yet**: `codeId: null, unassigned: true` (the owner assigns it in the app)
  - **break**: `codeId: null` without `unassigned`
- Segments are in time order and never overlap. `end: null` means "still running" and is only
  allowed on the last segment. Optional fields: `note` (short text), `taskId` (keep as is).
- `timeline`: set by Claude when it rewrites the day (see below). The app shows it.

### How the numbers work (why the timeline matters)

- **Paid** on a home day is the sum of logged work segments (code or no code); breaks and gaps don't count.
  On an office day it's `officeOut − officeIn − 30m lunch`, plus logged work outside that span.
  So **home-day work that isn't logged isn't paid**. That's the main reason for the timeline.
- **Logged** is work on a code. Work with no code is paid but not yet logged. A week can't be booked
  while any of its work has no code.
- Each week books 40h (8h per workday, minus leave) in quarter hours. The difference between paid and
  booked accumulates in a **bank** per code. `summary.json` has it.

The app validates every day it pulls. A day that breaks the rules above (unknown code, overlapping
segments, bad time) is **refused** and shown as an error on the phone, not stored, so it must be
fixed here.

## End-of-day timeline: what Claude does

When the owner asks for the day's timeline (or "today's hours"):

1. **Read** `hours/summary.json`, `hours/codes.json`, `hours/bookings.json` and the month file
   (`hours/worklog/YYYY-MM.json`). Use `get_repository_file` and read the latest version right before
   writing.
2. **Booked weeks are off-limits.** If `bookings.json` has an entry for the day's week (key = that week's
   Monday) with a `confirmedAt`, don't change any day in that week. Say so and stop.
3. **Build the timeline** from ActivityTracker, the day's Claude chats, calendar, e-mail and Slack,
   **anchored on what the owner logged by hand** for that day:
   - Keep the owner's segments as the frame. Their codes stay. Their notes are kept or made more
     specific, never dropped. Split or extend segments where the evidence shows more detail. Fill
     unlogged stretches with work segments only when the sources show actual work then.
   - Never invent work. Lunch, breaks and idle gaps stay breaks or gaps. Don't pad time to reach 8h.
   - Use a code only when the owner's own logging or an unambiguous match (project, client, meeting)
     makes it clear. Otherwise use `codeId: null, unassigned: true` with a note that says what the work
     was, so the owner can pick the code.
   - Notes: short (aim for under ~60 characters), about the work ("HQPack: review loader PR"). No copied message content, no confidential details.
   - Leave `officeIn`, `officeOut`, `officeLunch`, `dayOff` and `gapCodeId` alone unless the owner asks.
   - If the last segment is still running (`end: null`), ask when they stopped, unless they say
     they're still working.
4. **Mark the day** with `timeline`:
   `{ "by": "claude", "at": "<now, ISO with offset>", "summary": "<one line>", "before": { "segments": [...], "note": ... } }`.
   `before` is the day's `segments` and `note` exactly as they were before your first rewrite. If the
   day already has a `timeline.before`, keep that one (it's the owner's original hand log).
5. **Write** with `add_commit`: one `update` of the month file, changing only that day's entry. Every
   other day stays exactly as it was. Commit message: `timeline: YYYY-MM-DD — <summary>`. If the commit
   fails because the file changed, read it again and redo the change on the new version.
6. **Report back** briefly: the day's segments (time, code label or "no code", note), what you changed
   compared with the hand log, and the week so far. Take the week's numbers from `summary.json`, adjusted
   for the day you just wrote (the summary is from the phone's last sync, and counts running segments as 0).
   Include paid vs bookable and how much still has no code.

### Balancing out a week

If the week doesn't add up because something was missed or mislogged on another day (a forgotten
evening session, a meeting logged on the wrong code), you may correct **other days in unbooked weeks**
in the same way: evidence-based, with a `timeline` marker on each changed day, and listed clearly in
your report. Never in booked weeks, and never to make up hours.

### Never

- Edit `codes.json`, `projects.json`, `bookings.json`, `settings.json`, `summary.json` or this README,
  or anything outside `hours/`.
- Create new codes. Unknown work is `unassigned`.
- Change days in a week with a confirmed booking.
- Delete days or segments the owner logged unless the evidence shows they're wrong (and then say so).
