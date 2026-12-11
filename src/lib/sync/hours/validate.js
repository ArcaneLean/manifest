// Shape checks for records pulled from the data project. Claude (or a hand
// edit) can write anything there; a record that would break the Hours math
// is refused rather than stored — see merge.js.
import { ISO_DATE, keyedObject } from "../files.js";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export function validateDay(day, key, codeIds) {
  if (!day || typeof day !== "object") return "not an object";
  if (day.date !== key) return `date "${day.date}" doesn't match its key ${key}`;
  if (!ISO_DATE.test(day.date)) return "date must be yyyy-mm-dd";
  for (const f of ["officeIn", "officeOut"]) {
    if (day[f] != null && !HHMM.test(day[f])) return `${f} must be "HH:MM" or null`;
  }
  if (day.dayOff != null && day.dayOff !== "leave") return 'dayOff must be "leave" or null';
  if (day.note != null && typeof day.note !== "string") return "note must be text";
  if (day.gapCodeId != null && !codeIds.has(day.gapCodeId)) return `gapCodeId "${day.gapCodeId}" is not a known code`;
  if (!Array.isArray(day.segments)) return "segments must be a list";
  let prevEnd = -1;
  for (const [i, s] of day.segments.entries()) {
    const at = `segment ${i + 1}`;
    if (!s || typeof s !== "object") return `${at}: not an object`;
    if (!HHMM.test(s.start || "")) return `${at}: start must be "HH:MM"`;
    const last = i === day.segments.length - 1;
    if (s.end === null) {
      if (!last) return `${at}: only the last segment may be open (end null)`;
    } else if (!HHMM.test(s.end || "")) return `${at}: end must be "HH:MM" or null`;
    const start = toMin(s.start);
    if (start < prevEnd) return `${at}: overlaps the previous segment or is out of order`;
    if (s.end !== null) {
      if (toMin(s.end) <= start) return `${at}: end must be after start`;
      prevEnd = toMin(s.end);
    }
    if (s.codeId != null && !codeIds.has(s.codeId)) return `${at}: codeId "${s.codeId}" is not a known code`;
    if (s.unassigned != null && (s.unassigned !== true || s.codeId != null)) return `${at}: unassigned must be true and only with codeId null`;
    if (s.note != null && typeof s.note !== "string") return `${at}: note must be text`;
  }
  if (day.timeline != null && (typeof day.timeline !== "object" || Array.isArray(day.timeline))) return "timeline must be an object";
  return null;
}

const isText = (v) => typeof v === "string" && v.trim() !== "";
const optional = (v, ok) => v == null || ok(v);
const minutesMap = (m) => !!m && typeof m === "object" && !Array.isArray(m) && Object.values(m).every(Number.isInteger);

// A booking code. `labels` are the employer's booking labels allowed on this
// code (e.g. "320 Vrijgestelde uren" on Algemeen 240), with an optional
// weekly maximum; booking lines may carry one of them.
export function validateCode(c, key) {
  const e = keyedObject(c, key, "id");
  if (e) return e;
  if (!isText(c.name)) return "name must be non-empty text";
  if (!isText(c.projectId)) return "projectId must be a project id";
  if (c.labels == null) return null;
  if (!Array.isArray(c.labels)) return "labels must be a list";
  for (const [i, l] of c.labels.entries()) {
    if (!l || !isText(l.label)) return `label ${i + 1}: label must be non-empty text`;
    if (!optional(l.name, (v) => typeof v === "string")) return `label ${i + 1}: name must be text`;
    if (!optional(l.maxWeekMin, (v) => Number.isInteger(v) && v > 0)) return `label ${i + 1}: maxWeekMin must be whole minutes`;
  }
  return null;
}

const toDate = (iso) => new Date(`${iso}T12:00:00Z`);
const weekOf = (iso) => {
  const d = toDate(iso);
  return [...Array(7)].map((_, i) => new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10));
};

// A confirmed week. Lines may carry the employer `label` and a `note`;
// the bank only ever looks at codeId and minutes.
export function validateBooking(b, key, codeIds) {
  const e = keyedObject(b, key, "weekStart");
  if (e) return e;
  if (!ISO_DATE.test(b.weekStart) || toDate(b.weekStart).getUTCDay() !== 1) return "weekStart must be a Monday, YYYY-MM-DD";
  if (!Array.isArray(b.lines)) return "lines must be a list";
  const days = new Set(weekOf(b.weekStart));
  for (const [i, l] of b.lines.entries()) {
    const at = `line ${i + 1}`;
    if (!l || typeof l !== "object") return `${at}: not an object`;
    if (!days.has(l.date)) return `${at}: date ${l.date} isn't in this week`;
    if (!codeIds.has(l.codeId)) return `${at}: codeId "${l.codeId}" is not a known code`;
    if (!Number.isInteger(l.minutes) || l.minutes < 0) return `${at}: minutes must be whole minutes`;
    if (!optional(l.label, isText)) return `${at}: label must be text`;
    if (!optional(l.note, (v) => typeof v === "string")) return `${at}: note must be text`;
  }
  const g = b.gapMode;
  if (!g || !(g.kind === "proportional" || (g.kind === "single" && codeIds.has(g.codeId)))) return 'gapMode must be { "kind": "proportional" } or { "kind": "single", "codeId": <known code> }';
  if (!minutesMap(b.earned)) return "earned must be { codeId: minutes }";
  if (!optional(b.confirmedAt, Number.isFinite)) return "confirmedAt must be a timestamp (ms)";
  if (!optional(b.bankAfter, minutesMap)) return "bankAfter must be { codeId: minutes }";
  return null;
}

const KEY_FIELD = { projects: "id", hoursSettings: "id" };

// Returns a validator for records of `store`. Days and bookings are checked
// against the codes this round ends with (`merged.bookingcodes`, merged first).
export function validatorFor(store, merged = {}) {
  const codeIds = () => new Set((merged.bookingcodes || []).map((c) => c.id));
  if (store === "worklog") {
    const ids = codeIds();
    return (r, key) => validateDay(r, key, ids);
  }
  if (store === "bookings") {
    const ids = codeIds();
    return (r, key) => validateBooking(r, key, ids);
  }
  if (store === "bookingcodes") return validateCode;
  return (r, key) => keyedObject(r, key, KEY_FIELD[store]);
}
