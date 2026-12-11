import { useEffect, useState } from "react";
import { listTasks, putTask, deleteTask } from "../lib/tasksRepo.js";
import { getTemplate } from "../lib/templatesRepo.js";
import { advanceOnce, occurrenceDates } from "../lib/recurrence.js";
import { parseISODate } from "../lib/dateUtils.js";
import { onStoresChanged } from "../lib/sync/events.js";

// Completed tasks older than this are purged automatically on load — there's
// no settings view yet to make this configurable (see ARCHITECTURE.md §7).
const COMPLETED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function useTasks() {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);

  // Reloads when a sync pulls task changes in, or a recurring template's
  // next occurrence is added in the background (ARCHITECTURE.md §6.2).
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      listTasks().then((loaded) => {
        if (cancelled) return;
        const cutoff = Date.now() - COMPLETED_RETENTION_MS;
        const expiredIds = new Set(
          loaded.filter((t) => t.done && t.completedAt && t.completedAt < cutoff).map((t) => t.id)
        );
        expiredIds.forEach((id) => deleteTask(id));
        setTasks(loaded.filter((t) => !expiredIds.has(t.id)));
        setLoading(false);
      });
    load();
    const off = onStoresChanged(["tasks"], load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Completing (or deleting/"skipping" — see removeTask) a task linked to a
  // recurring template (its "anchor" — see ARCHITECTURE.md §7) instantiates
  // the next occurrence, stepped forward from the anchor's own planned date
  // rather than today's date, so resolving an occurrence early never skips
  // ahead in the schedule. Anchors may carry a startDate, a dueDate, or
  // both (per the template's recurring.dateField); dueDate is preferred as
  // the anchor date when both are present since it's the deadline.
  const spawnNextOccurrence = async (anchorTask) => {
    const template = await getTemplate(anchorTask.templateId);
    const anchorDateISO = anchorTask.dueDate || anchorTask.startDate;
    if (!template?.recurring || !anchorDateISO) return;
    const nextDate = advanceOnce(template.recurring, parseISODate(anchorDateISO));
    const nextTask = {
      id: crypto.randomUUID(),
      text: template.text,
      done: false,
      urgent: template.urgent,
      important: template.important,
      tags: template.tags,
      ...occurrenceDates(template, nextDate),
      templateId: template.id,
      createdAt: Date.now(),
      completedAt: null,
    };
    setTasks((prev) => [...prev, nextTask]);
    putTask(nextTask);
  };

  // Reads `tasks` (this hook's own state, not the setTasks updater's `prev`)
  // to compute the toggled task, so the side effects below (putTask,
  // spawnNextOccurrence) run exactly once — React may invoke a setState
  // updater function more than once per call (e.g. Strict Mode in dev), and
  // spawnNextOccurrence isn't idempotent: it mints a new task id each time.
  const toggleTask = (id) => {
    const current = tasks.find((t) => t.id === id);
    if (!current) return;
    const updated = { ...current, done: !current.done, completedAt: !current.done ? Date.now() : null };
    setTasks((prev) => prev.map((t) => (t.id === id ? updated : t)));
    putTask(updated);
    if (updated.done && updated.templateId) spawnNextOccurrence(updated);
  };

  const addTask = ({ text, urgent, important, tags: taskTags, startDate, dueDate }) => {
    const task = {
      id: crypto.randomUUID(),
      text,
      done: false,
      urgent,
      important,
      tags: taskTags,
      startDate: startDate || null,
      dueDate: dueDate || null,
      templateId: null,
      createdAt: Date.now(),
      completedAt: null,
    };
    setTasks((prev) => [...prev, task]);
    putTask(task);
    return task;
  };

  // Deleting a recurring template's open anchor is treated as "skip this
  // occurrence" rather than ending the series: the next occurrence is
  // instantiated immediately (same handoff as completing it — see
  // spawnNextOccurrence), so the series keeps going instead of vanishing
  // from the Calendar until the next self-healing check on load. Reads
  // `tasks` (this hook's own state, not the setTasks updater's `prev`) for
  // the same reason toggleTask does — see the note in ARCHITECTURE.md §7.
  const removeTask = (id) => {
    const current = tasks.find((t) => t.id === id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    deleteTask(id);
    if (current && !current.done && current.templateId) spawnNextOccurrence(current);
  };

  const updateTask = (id, updates) => {
    setTasks((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, ...updates } : t));
      const updated = next.find((t) => t.id === id);
      if (updated) putTask(updated);
      return next;
    });
  };

  return { tasks, loading, toggleTask, addTask, removeTask, updateTask };
}
