# Manifest Hours data

This folder holds the owner's work hours. **Claude on the work laptop keeps it**: it marks office
arrival and departure, writes the day's timeline, and books the week. The Manifest app on the owner's
phone only *shows* these hours and banks (read-only). The project's other folders (`tasks/`,
`ledger/`) are the owner's personal apps, with READMEs of their own: hours work never touches them.
See the project's root `README.md` for how syncing works.

> This README and `tools/hours.mjs` are written by the Manifest app and overwritten on every app
> update. Don't edit them here.

## The calculator: `hours/tools/hours.mjs`

**Never do hours math by hand.** Paid time, the unlogged gap, earned time per code, the booking
suggestion and the bank all come from this script. It is the app's own code, so its numbers are the
numbers the owner sees on the phone.

To run it, copy the files it needs from this project into your code sandbox **at the same paths**
(read each one with `get_repository_file`), then run it with Node 18 or later from the folder that
holds `hours/`:

```
hours/tools/hours.mjs
hours/codes.json  hours/projects.json  hours/settings.json
hours/days/YYYY/<every day of the week you're working on>.json
hours/bookings/YYYY/<the latest booking before that week>.json   (for the bank)
```

```
node hours/tools/hours.mjs week [date]        # the week: per day and per code, the bank, what blocks booking
node hours/tools/hours.mjs day [date]         # one day: segments with durations, paid, logged, gap
node hours/tools/hours.mjs suggest [date]     # booking suggestion + editable draft
node hours/tools/hours.mjs book draft.json --write   # check the booking, write its file
node hours/tools/hours.mjs bank               # bank per code after the last booking
node hours/tools/hours.mjs codes              # code ids, names and their labels
```

- "Today" and "now" are the Europe/Amsterdam clock, whatever the sandbox's clock is. Override with
  `--today YYYY-MM-DD` and `--now HH:MM`. Add `--json` for machine-readable output.
- The bank starts from the `bankAfter` of the latest booking before the week. If that booking has
  none (bookings made in the app before this tool), the script needs **every** booking file since the
  opening balance and says so on its `bank in` line. Read that line before you report a bank.
- When it says something blocks a booking, fix that first. Don't work around it.

## Files

| File | What | Who writes it |
|---|---|---|
| `hours/days/YYYY/YYYY-MM-DD.json` | One day: office visit, segments, notes | **Claude** |
| `hours/bookings/YYYY/YYYY-MM-DD.json` | One confirmed week (named after its Monday) | **Claude**, only with `book` output |
| `hours/codes.json` | Booking codes, keyed by id | Claude, only when the owner asks |
| `hours/projects.json` | Projects (each code belongs to one), keyed by id | Claude, only when the owner asks |
| `hours/settings.json` | Bookable minutes per week, lunch length, gap mode, opening bank | Claude, only when the owner asks |
| `hours/tools/hours.mjs` | The calculator | the app |

All JSON uses sorted keys and 2-space indents (the app normalizes it). Times are local
`"HH:MM"`, dates are `"YYYY-MM-DD"`, and durations are whole minutes. A day or booking file holds that one
record. Its `date`/`weekStart` must match the file name. Create the file (`create` action) the
first time something happens on that day.

### A day (`hours/days/2026/2026-12-10.json`)

```json
{
  "date": "2026-12-10",
  "officeIn": "08:05",
  "officeOut": "16:40",
  "officeLunch": true,
  "note": "day note",
  "segments": [
    { "start": "08:20", "end": "10:00", "codeId": "<id from codes.json>", "note": "HQPack: sprint planning" },
    { "start": "10:00", "end": "10:15", "codeId": null },
    { "start": "10:15", "end": "12:30", "codeId": null, "unassigned": true, "note": "data pipeline debugging" }
  ],
  "timeline": { "by": "claude", "at": "2026-12-10T17:45:00+01:00", "summary": "..." }
}
```

- `officeIn` / `officeOut`: arrival at and departure from the office (absent on a home day).
  `officeLunch: false` means no 30-minute lunch deduction that day.
- `dayOff: "leave"` for a day of leave (with `"segments": []`). Leave lowers the week's bookable hours.
- `gapCodeId` (optional): the code this day's unlogged office time goes to. Use it only when the owner asks.
- Segment kinds:
  - **work on a code**: `codeId` is an id from `codes.json`
  - **work, no code yet**: `codeId: null, unassigned: true`
  - **break**: `codeId: null` without `unassigned`
- Segments are in time order and never overlap. `end: null` means "still running" and is allowed only
  on the last segment. Optional per segment: `note` (short text), `taskId` (keep as is).
- `timeline`: set when Claude writes the day's timeline. `before` (optional) keeps an earlier version
  of `segments`/`note` that the timeline replaced.

### How the numbers work

- **Paid** on an office day is `officeOut − officeIn − 30m lunch`, plus logged work outside that span.
  On a home day it is the sum of the work segments, so **home work that isn't in a segment isn't paid**.
- **Logged** is work on a code. Work with no code yet is paid, but the week can't be booked until it
  has a code.
- **Earned** per code is its logged time plus a share of the unlogged office time. The share follows the
  code's logged share (`proportional`) or goes to one code (`single`). See `settings.json` `gapMode`.
- Each week books 8h per workday (leave days 0) in quarter hours. Earned minus booked accumulates in a
  **bank** per code. The bank starts from `settings.json` `opening`
  (`{ "weekStart": "<Monday>", "perCode": { "<codeId>": minutes } }`).

The app validates every file it pulls. A file that breaks these rules is **refused**: it shows as an
error on the phone and isn't stored there. Fix it here.

## The workflow

The owner works. Claude keeps the hours. Every change is one small commit, and every day and
week is confirmed by the owner before it's written.

### "I'm at the office" / "I'll leave at 17:15"

Set `officeIn` (now, Amsterdam time, unless they give a time) or `officeOut` on today's day file.
Create the file if it doesn't exist (`{ "date": ..., "segments": [] }`). Commit: `hours: in 08:05`
or `hours: out 17:15`. A departure time in the future is fine: the day counts up to it.

### "Make the timeline" (end of day, or for an earlier day)

1. Read the day's file, if any, and `codes.json`. **If the day's week is booked** (its file exists
   under `hours/bookings/`), stop and say so.
2. Build the day's segments from ActivityTracker, the day's Claude chats, calendar, e-mail and Slack.
   If the day already has segments (the owner's own or an earlier timeline), use them as the frame:
   keep their codes and notes, and refine them.
   - Never invent work. Lunch, breaks and idle gaps stay breaks or gaps. Don't pad to reach 8h.
   - Use a code only when it's clear: an earlier choice of the owner's, or an unambiguous match
     (project, client, meeting). Otherwise use `codeId: null, unassigned: true` with a note about the work.
   - Notes are short (under ~60 characters) and about the work ("HQPack: review loader PR"). Never copy
     message contents or confidential details.
   - Leave `officeIn`, `officeOut`, `officeLunch` and `dayOff` alone unless the owner says otherwise.
3. Write the day file into the sandbox and run `day <date>` (and `week`) to check it and get the numbers.
4. **Show the owner** the segments (time, code or "no code", note), paid vs logged, and the week so far.
   Ask them to confirm or correct, including the codes for any "no code" work. Repeat until they confirm.
5. Commit the day file with `timeline` set: `timeline: YYYY-MM-DD — <summary>`.
   If the commit fails because the file changed, read it again and redo the change.

You may correct **other days in unbooked weeks** the same way: when something was missed or
mislogged, with evidence and the owner's confirmation.

### "Book the week"

1. Copy the week's files into the sandbox (see the calculator above) and run `suggest <date>`.
   If it lists blockers (no-code work, a day still running, the week not over), resolve them first.
2. Show the owner the suggestion: the grid per day and code, and the bank in / earned / booked / bank out.
3. The owner adjusts it in the chat ("2h of Monday's Algemeen as 320", "move 1h from Dev to Algemeen on
   Tuesday"). Edit the draft's `lines` accordingly. A line can carry `"label"` (one of the code's labels,
   see `codes` output) and a `"note"`. Then run `book draft.json` and show the result again. Repeat
   until it's valid **and** the owner confirms it.
4. Run `book draft.json --write`, and create the file it names
   (`hours/bookings/YYYY/<Monday>.json`) with exactly the content it prints. Commit: `book: wk 50`.

`book` checks everything: 8h per workday, quarter hours, known and non-archived codes, allowed labels
and their weekly maximum (e.g. 320 at most 4h), and no blocking problems. It adds `earned`, `gapMode`,
`confirmedAt` and `bankAfter`. **Never write or edit a booking file by hand.** A booked week is
final. To change it, run `book … --rebook`, and only on the latest booked week.

### Labels (e.g. 320 Vrijgestelde uren)

Some employer booking labels count toward another code. For example, "320 Vrijgestelde uren" is booked
as Algemeen 240 time, at most 4h a week, and has no bank of its own. That's a label on the code in
`codes.json`:

```json
"labels": [{ "label": "320", "name": "Vrijgestelde uren", "maxWeekMin": 240 }]
```

The bank only follows the code. The label is for the employer's booking form.

### Never

- Edit `tools/hours.mjs` or this README, or anything outside `hours/`.
- Create codes, or change `codes.json`, `projects.json` or `settings.json`, unless the owner asks.
  Unknown work is `unassigned`.
- Change days in a booked week, or write a booking the owner hasn't confirmed.
- Delete days or segments the owner logged unless the evidence shows they're wrong. If you do, say so.
