import { useEffect, useState } from "react";
import { onHoursDataChanged } from "../lib/hoursSync/events.js";
import { listWorklog, putWorklogEntry, deleteWorklogEntry } from "../lib/hoursRepo.js";
import { shouldKeepDay, openSegment, withNote, withPick, assignSegments } from "../lib/hours2/day.js";

// Hours 2.0 worklog — one WorkDay per date (see ARCHITECTURE.md §7 "Hours
// 2.0"): an optional office visit (officeIn/officeOut/officeLunch), an
// optional dayOff, code-tagged segments (codeId null = break, or work with no code yet
// when `unassigned`), and free-text
// notes on the day and on segments (never read by the Hours math).
export function useHours() {
  const [worklog, setWorklog] = useState({});
  const [loading, setLoading] = useState(true);

  // Reloads when a Hours sync pulls changes in (ARCHITECTURE.md §6.2).
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      listWorklog().then((entries) => {
        if (cancelled) return;
        setWorklog(Object.fromEntries(entries.map((e) => [e.date, e])));
        setLoading(false);
      });
    load();
    const off = onHoursDataChanged(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Applies `fn` to a day (a fresh empty one if it doesn't exist yet) and
  // persists the result — or deletes the row once nothing is left on it.
  // The put runs inside the updater so it always sees the latest state; it's
  // idempotent, so a double-invoked updater (Strict Mode) is harmless.
  const updateDay = (date, fn) => {
    setWorklog((prev) => {
      const current = prev[date] || { date, segments: [] };
      const next = { ...fn(current), date };
      const out = { ...prev };
      if (shouldKeepDay(next)) {
        out[date] = next;
        putWorklogEntry(next);
      } else {
        delete out[date];
        deleteWorklogEntry(date);
      }
      return out;
    });
  };

  const saveDay = (day) => updateDay(day.date, () => day);
  const clearDay = (date) => updateDay(date, () => ({ date, segments: [] }));

  // Closes the open segment at `time`. `note` (when given) replaces the
  // closing segment's note — the clock-out / switch prompt.
  const closeOpen = (segments, time, note) => {
    const open = segments.length && !segments[segments.length - 1].end;
    if (!open) return segments;
    const last = { ...segments[segments.length - 1], end: time };
    return [...segments.slice(0, -1), note === undefined ? last : withNote(last, note)];
  };

  // Starts logging (also resumes after clocking out, e.g. an evening at
  // home after an office day): appends an open segment on `codeId`.
  // `taskId` is set when started from Work tasks (ARCHITECTURE.md §7 "Work
  // tasks") — the Hours math ignores it; it only drives per-task actuals.
  // `codeId` may also be NO_CODE (work, code decided later). `closingNote`
  // (switch only) is the note for the segment being closed; `note` the new
  // segment's own (e.g. a reused note when switching back to earlier work).
  const clockIn = (date, time, codeId, taskId, closingNote, note) =>
    updateDay(date, (d) => ({
      ...d,
      segments: [
        ...closeOpen(d.segments || [], time, closingNote),
        withNote(withPick({ start: time, end: null, ...(taskId ? { taskId } : {}) }, codeId), note),
      ],
    }));

  // Closes the open segment and opens one on a different code/break.
  const switchSegment = clockIn;

  const clockOut = (date, time, note) =>
    updateDay(date, (d) => (openSegment(d) ? { ...d, segments: closeOpen(d.segments, time, note) } : d));

  // Notes: the day note, and the note on segment `index` of that day.
  const setDayNote = (date, text) => updateDay(date, (d) => withNote(d, text));
  const setSegmentNote = (date, index, text) =>
    updateDay(date, (d) => ({ ...d, segments: (d.segments || []).map((s, i) => (i === index ? withNote(s, text) : s)) }));

  // Puts segments `indexes` of a day on a code — deciding afterwards where
  // time logged against notes goes.
  const assignCode = (date, indexes, codeId) => updateDay(date, (d) => assignSegments(d, indexes, codeId));

  // Office arrival/departure — separate from logging: paid from arrival even
  // if the first log starts later.
  const arrive = (date, time) => updateDay(date, (d) => ({ ...d, officeIn: time, officeOut: d.officeOut || null }));
  const leave = (date, time) => updateDay(date, (d) => ({ ...d, officeOut: time }));

  return { worklog, loading, updateDay, saveDay, clearDay, clockIn, switchSegment, clockOut, arrive, leave, setDayNote, setSegmentNote, assignCode };
}
