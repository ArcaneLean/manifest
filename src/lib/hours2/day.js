// Per-day Hours 2.0 math — see ARCHITECTURE.md §7 ("Hours 2.0"). Pure: no
// IndexedDB/React. A day is a WorkDay:
//   { date, officeIn?, officeOut?, officeLunch?, dayOff?, gapCodeId?, note?, segments: [{start, end, codeId, unassigned?, taskId?, note?}] }
// `codeId: null` is a break — unless `unassigned: true`: work whose code is
// decided later (paid, but on no code until assigned). Times are local "HH:MM"; `nowMin` (minutes since
// midnight) is passed only for today, to project open segments / an open
// office visit up to now.
import { timeToMinutes } from "../timeUtils.js";

export const DEFAULT_LUNCH_MIN = 30;

// The code this day's unlogged gap (paid − logged) goes to, or null to
// follow the week's gap mode at booking time.
export function dayGapCode(day) {
  return (day && day.gapCodeId) || null;
}

// Segment kinds. `NO_CODE` is the UI's pick value for "work, code decided
// later"; it is stored as `{ codeId: null, unassigned: true }`.
export const NO_CODE = "no-code";

export function isUnassigned(seg) {
  return !!seg && !seg.codeId && !!seg.unassigned;
}

export function isWorkSegment(seg) {
  return !!seg && (!!seg.codeId || !!seg.unassigned);
}

// A segment's `codeId`/`unassigned` set from a pick: a code id, null
// (break) or NO_CODE. A break drops the work-task link.
export function withPick(seg, pick) {
  const { unassigned: _u, taskId, ...rest } = seg;
  if (pick === NO_CODE) return { ...rest, ...(taskId ? { taskId } : {}), codeId: null, unassigned: true };
  if (!pick) return { ...rest, codeId: null };
  return { ...rest, ...(taskId ? { taskId } : {}), codeId: pick };
}

export function isLeave(day) {
  return !!day && day.dayOff === "leave";
}

function segmentBounds(seg, nowMin) {
  const start = timeToMinutes(seg.start);
  if (start === null) return null;
  let end = seg.end ? timeToMinutes(seg.end) : nowMin;
  if (end === null || end === undefined) return null;
  if (end < start) end = start;
  return [start, end];
}

function officeBounds(day, nowMin) {
  if (!day || !day.officeIn) return null;
  const start = timeToMinutes(day.officeIn);
  let end = day.officeOut ? timeToMinutes(day.officeOut) : nowMin;
  if (end === null || end === undefined) return null;
  if (end < start) end = start;
  return [start, end];
}

// Whether the 30m office lunch is deducted — on by default for any day with
// an office visit, switched off per day.
export function hasOfficeLunch(day) {
  return !!day && !!day.officeIn && day.officeLunch !== false;
}

export function loggedByCode(day, nowMin) {
  const out = {};
  if (!day || !day.segments) return out;
  for (const seg of day.segments) {
    if (!seg.codeId) continue;
    const b = segmentBounds(seg, nowMin);
    if (!b) continue;
    const min = b[1] - b[0];
    if (min <= 0) continue;
    out[seg.codeId] = (out[seg.codeId] || 0) + min;
  }
  return out;
}

// Minutes of work with no code yet (still to assign).
export function unassignedMinutes(day, nowMin) {
  let total = 0;
  for (const seg of (day && day.segments) || []) {
    if (!isUnassigned(seg)) continue;
    const b = segmentBounds(seg, nowMin);
    if (b) total += Math.max(0, b[1] - b[0]);
  }
  return total;
}

// Unassigned work grouped by note (case-insensitive), in order of first
// appearance: [{ note, minutes, indexes }] — `note` is "" for none. Lets
// time logged against a note be put on a code in one go at the end of the day.
export function unassignedGroups(day, nowMin) {
  const groups = new Map();
  (day?.segments || []).forEach((seg, i) => {
    if (!isUnassigned(seg)) return;
    const key = (seg.note || "").toLowerCase();
    if (!groups.has(key)) groups.set(key, { note: seg.note || "", minutes: 0, indexes: [] });
    const g = groups.get(key);
    const b = segmentBounds(seg, nowMin);
    if (b) g.minutes += Math.max(0, b[1] - b[0]);
    g.indexes.push(i);
  });
  return [...groups.values()];
}

// Puts segments `indexes` of a day on `pick` (a code id or NO_CODE).
export function assignSegments(day, indexes, pick) {
  const set = new Set(indexes);
  return { ...day, segments: (day.segments || []).map((s, i) => (set.has(i) ? withPick(s, pick) : s)) };
}

// Notes used on work segments, most recent first, unique (case-insensitive):
// [{ note, pick }] where `pick` is the code it was last on, or NO_CODE.
// For reusing a note when switching back to something worked on earlier.
// `exclude` (the running segment's note) is left out.
export function recentNotes(worklog, { limit = 8, exclude } = {}) {
  const seen = new Set(exclude ? [exclude.toLowerCase()] : []);
  const out = [];
  const dates = Object.keys(worklog || {}).sort().reverse();
  for (const date of dates) {
    const segs = worklog[date].segments || [];
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i];
      if (!s.note || !isWorkSegment(s)) continue;
      const key = s.note.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ note: s.note, pick: s.codeId || NO_CODE });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function sumValues(map) {
  return Object.values(map).reduce((s, v) => s + v, 0);
}

export function loggedMinutes(day, nowMin) {
  return sumValues(loggedByCode(day, nowMin));
}

// `out − in − lunch` (lunch only when toggled on), never negative.
export function officeMinutes(day, { lunchMin = DEFAULT_LUNCH_MIN, nowMin } = {}) {
  const b = officeBounds(day, nowMin);
  if (!b) return 0;
  return Math.max(0, b[1] - b[0] - (hasOfficeLunch(day) ? lunchMin : 0));
}

// Paid = office time + logged work *outside* the office span. A segment that
// straddles arrival/departure only counts its outside part, so nothing is
// double-counted. Leave days pay 0 here — leave is handled by lowering the
// week's bookable hours instead (bank-neutral).
export function paidMinutes(day, { lunchMin = DEFAULT_LUNCH_MIN, nowMin } = {}) {
  if (!day || isLeave(day)) return 0;
  const office = officeBounds(day, nowMin);
  let outside = 0;
  for (const seg of day.segments || []) {
    if (!isWorkSegment(seg)) continue;
    const b = segmentBounds(seg, nowMin);
    if (!b) continue;
    let len = b[1] - b[0];
    if (office) {
      const overlap = Math.max(0, Math.min(b[1], office[1]) - Math.max(b[0], office[0]));
      len -= overlap;
    }
    outside += Math.max(0, len);
  }
  return officeMinutes(day, { lunchMin, nowMin }) + outside;
}

export function openSegment(day) {
  if (!day || !day.segments || day.segments.length === 0) return null;
  const last = day.segments[day.segments.length - 1];
  return last.end ? null : last;
}

export function isAtOffice(day) {
  return !!day && !!day.officeIn && !day.officeOut;
}

export function hasAnyData(day) {
  return !!day && ((day.segments && day.segments.length > 0) || !!day.officeIn || !!day.officeOut || isLeave(day));
}

// Notes — a day note (`day.note`) and per-segment notes (`seg.note`). Free
// text for deciding codes at booking time; the Hours math never reads them.
// Stored trimmed; an empty note is removed, not kept as "".
export function cleanNote(text) {
  return typeof text === "string" ? text.trim() : "";
}

export function withNote(obj, text) {
  const note = cleanNote(text);
  const { note: _old, ...rest } = obj;
  return note ? { ...rest, note } : rest;
}

export function hasNotes(day) {
  return !!day && (!!day.note || (day.segments || []).some((s) => !!s.note));
}

// Whether a WorkDay row is worth storing: any Hours data, or just a note.
export function shouldKeepDay(day) {
  return hasAnyData(day) || hasNotes(day);
}

// "empty" | "leave" | "open" (today, still running) | "incomplete" (a past
// day left running — forgot to clock out/leave) | "done".
export function dayStatus(day, { isPast, isToday } = {}) {
  if (!hasAnyData(day)) return "empty";
  if (isLeave(day)) return "leave";
  const running = !!openSegment(day) || isAtOffice(day) || (!!day.officeOut && !day.officeIn);
  if (!running) return "done";
  if (isToday) return "open";
  return isPast ? "incomplete" : "open";
}

// "office" | "home" | "office+home" | "leave" | null — how a day row labels
// itself. Mixed = an office visit plus logged work outside its span.
export function dayKind(day, opts = {}) {
  if (!hasAnyData(day)) return null;
  if (isLeave(day)) return "leave";
  if (!day.officeIn) return "home";
  const office = officeMinutes(day, opts);
  const paid = paidMinutes(day, opts);
  return paid > office ? "office+home" : "office";
}
