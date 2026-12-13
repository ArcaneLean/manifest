# Planner day notes

> This README is written by the Manifest app and overwritten on every app update. Don't edit it here.
> The rest of `planner/` (its own README, preferences, the card template) is Claude's: see `planner/README.md`.

The **Planner** app on the owner's phone syncs this folder: one note per planned day,
`YYYY-MM-DD.md`. It shows the day's note and lets the owner tick things off during the day. The
notes are free-form markdown, written for a person to read: there's no fixed structure, so plan
unusual days however suits them. The app reads a few conventions:

- **Checkboxes** are what the owner can tick off: `- [ ] Boodschappen` (open), `- [x] Boodschappen`
  (done). The app changes only the `[ ]`/`[x]` of the line tapped. Write everything the owner
  will *do* as a checkbox; plain bullets (`- 12:00 lunch`) are for information and anchors.
- **Times**: an item that starts with a time (`09:30`, `~21:15`, `15:30–16:30`) shows it in a time
  column, and on today's note the item whose time it is now is highlighted. Untimed items
  (care days: "next, when there's a moment") are fine; list them in order.
- **Linked tasks**: end a checkbox line with `<!-- task:<task id> -->` (the full id from
  `tasks/tasks.json`). The comment is hidden in the app and on GitLab. Ticking the line in the app
  also completes that task in the Task manager, and unticking it reopens the task. When you mark a
  linked task done yourself (the owner reports back), tick its line as well.
- **Wrapping**: a list item may continue on the next lines, indented by two spaces. Nested items
  are indented by two spaces too.
- Headings (`#`, `##`, `###`), **bold**, *italic*, `code`, `> quotes`, `---` and simple tables are
  shown as such. Anything else is shown as plain text.
- The first `# heading` is the note's title in the app.

The owner can also edit a whole note as text in the app, or write one for a day you haven't
planned: **read the file right before writing it**, as always. When you and the phone both
changed the same day between syncs, your version wins and the phone keeps its own on the sync
screen's "changed on both sides" list. So when the owner may be ticking things off today, change
today's note only when needed, and keep the ticks that are already there.

Write one file per date, named after it; don't rename or delete day files (deleting one removes
it from the phone).
