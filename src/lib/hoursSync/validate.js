// Shape checks for records pulled from the data project. Claude (or a hand
// edit) can write anything there; a record that would break the Hours math
// is refused rather than stored — see merge.js.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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

const KEY_FIELD = { projects: "id", bookingcodes: "id", bookings: "weekStart", hoursSettings: "id" };

// Returns a validator for records of `store`, or one that accepts anything.
export function validatorFor(store, codeIds) {
  if (store === "worklog") return (r, key) => validateDay(r, key, codeIds);
  const field = KEY_FIELD[store];
  return (r, key) => {
    if (!r || typeof r !== "object" || Array.isArray(r)) return "not an object";
    if (String(r[field]) !== key) return `${field} "${r[field]}" doesn't match its key ${key}`;
    return null;
  };
}
