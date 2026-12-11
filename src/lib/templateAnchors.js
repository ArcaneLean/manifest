// Keeps every recurring template's one open "anchor" task in place — see
// ARCHITECTURE.md §7 ("Recurring templates on the Calendar").
import { listTasks, putTask } from "./tasksRepo.js";
import { listTemplates } from "./templatesRepo.js";
import { startOfToday, parseISODate } from "./dateUtils.js";
import { advanceOnce, firstOccurrenceOnOrAfter, occurrenceDates } from "./recurrence.js";
import { emitDataChanged } from "./sync/events.js";

// Where a template's next anchor goes when it has none open: the schedule's
// first occurrence on or after today — or, if an occurrence was completed
// (in the app, by Claude in the data project, on another device), the one
// after that occurrence when that's later, so completing early never
// reschedules the same date again.
export function nextAnchorDate(template, tasks, today = startOfToday()) {
  const rule = template.recurring;
  let date = firstOccurrenceOnOrAfter(rule, today);
  const done = tasks
    .filter((t) => t.templateId === template.id && t.done && (t.dueDate || t.startDate))
    .map((t) => t.dueDate || t.startDate)
    .sort();
  if (done.length) {
    const after = advanceOnce(rule, parseISODate(done[done.length - 1]));
    if (after > date) date = after;
  }
  return date;
}

// Checks run one at a time: two at once (a view loading while a sync
// finishes) would each see no open anchor and both add one.
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function addAnchorIfMissing(template, tasks) {
  if (!template.recurring) return null;
  if (tasks.some((t) => t.templateId === template.id && !t.done)) return null;
  const anchor = {
    id: crypto.randomUUID(),
    text: template.text,
    done: false,
    urgent: template.urgent,
    important: template.important,
    tags: template.tags,
    ...occurrenceDates(template, nextAnchorDate(template, tasks)),
    templateId: template.id,
    createdAt: Date.now(),
    completedAt: null,
  };
  await putTask(anchor);
  return anchor;
}

// Ensures a recurring template has exactly one open anchor task (the one
// real, completable Task linked via templateId). Called on template
// creation and whenever recurring is switched on. No-op for one-off
// templates or templates that already have an open anchor. Returns the
// created task, if any.
export function ensureAnchor(template) {
  return serial(async () => addAnchorIfMissing(template, await listTasks()));
}

// Every template at once: the self-healing check on load (legacy
// templates, an anchor deleted directly) and after a sync pulled task
// changes. Tells the task hooks to reload when it added any.
export function ensureAllAnchors() {
  return serial(async () => {
    const [templates, tasks] = await Promise.all([listTemplates(), listTasks()]);
    let added = 0;
    for (const t of templates) {
      const anchor = await addAnchorIfMissing(t, tasks);
      if (anchor) {
        tasks.push(anchor);
        added++;
      }
    }
    if (added) emitDataChanged(["tasks"]);
    return added;
  });
}
