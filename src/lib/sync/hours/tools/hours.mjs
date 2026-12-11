// Hours calculator for this data project — see hours/README.md.
// Generated from the Manifest app's Hours code (src/lib/hoursCalc); don't edit:
// the app overwrites this file on its next sync.
// Run with Node 18+: node hours.mjs --help

// src/lib/hoursCalc/main.js
import fs from "node:fs";
import path from "node:path";

// src/lib/dateUtils.js
function toISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function parseISODate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function startOfWeekMonday(d) {
  const day = (d.getDay() + 6) % 7;
  const monday = new Date(d);
  monday.setDate(d.getDate() - day);
  return monday;
}
function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

// src/lib/hours2/week.js
var WORKDAYS_PER_WEEK = 5;
function weekStartOf(dateOrISO) {
  const d = typeof dateOrISO === "string" ? parseISODate(dateOrISO) : dateOrISO;
  return toISO(startOfWeekMonday(d));
}
function addDaysISO(iso, n) {
  return toISO(addDays(parseISODate(iso), n));
}
function weekDays(weekStartISO) {
  return Array.from({ length: 7 }, (_, i) => addDaysISO(weekStartISO, i));
}
function isWeekend(iso) {
  const day = parseISODate(iso).getDay();
  return day === 0 || day === 6;
}
function isoWeekNumber(iso) {
  const d = parseISODate(iso);
  const thursday = addDays(d, 3 - (d.getDay() + 6) % 7);
  const jan1 = new Date(thursday.getFullYear(), 0, 1);
  return 1 + Math.floor(Math.round((thursday - jan1) / 864e5) / 7);
}
var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
var WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function monthShort(d) {
  return MONTHS[d.getMonth()];
}
function weekRangeLabel(weekStartISO) {
  const start = parseISODate(weekStartISO);
  const end = addDays(start, WORKDAYS_PER_WEEK - 1);
  if (start.getMonth() === end.getMonth()) return `${start.getDate()}\u2013${end.getDate()} ${monthShort(start)}`;
  return `${start.getDate()} ${monthShort(start)} \u2013 ${end.getDate()} ${monthShort(end)}`;
}
function weekLabel(weekStartISO) {
  return `wk ${isoWeekNumber(weekStartISO)} \xB7 ${weekRangeLabel(weekStartISO)}`;
}
function dayLabel(iso) {
  const d = parseISODate(iso);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()}`;
}

// src/lib/timeUtils.js
function timeToMinutes(hhmm2) {
  if (!hhmm2) return null;
  const [h, m] = hhmm2.split(":").map(Number);
  return h * 60 + m;
}

// src/lib/hours2/day.js
var DEFAULT_LUNCH_MIN = 30;
function dayGapCode(day) {
  return day && day.gapCodeId || null;
}
function isUnassigned(seg) {
  return !!seg && !seg.codeId && !!seg.unassigned;
}
function isWorkSegment(seg) {
  return !!seg && (!!seg.codeId || !!seg.unassigned);
}
function isLeave(day) {
  return !!day && day.dayOff === "leave";
}
function segmentBounds(seg, nowMin) {
  const start = timeToMinutes(seg.start);
  if (start === null) return null;
  let end = seg.end ? timeToMinutes(seg.end) : nowMin;
  if (end === null || end === void 0) return null;
  if (end < start) end = start;
  return [start, end];
}
function officeBounds(day, nowMin) {
  if (!day || !day.officeIn) return null;
  const start = timeToMinutes(day.officeIn);
  let end = day.officeOut ? timeToMinutes(day.officeOut) : nowMin;
  if (end === null || end === void 0) return null;
  if (end < start) end = start;
  return [start, end];
}
function hasOfficeLunch(day) {
  return !!day && !!day.officeIn && day.officeLunch !== false;
}
function loggedByCode(day, nowMin) {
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
function unassignedMinutes(day, nowMin) {
  let total = 0;
  for (const seg of day && day.segments || []) {
    if (!isUnassigned(seg)) continue;
    const b = segmentBounds(seg, nowMin);
    if (b) total += Math.max(0, b[1] - b[0]);
  }
  return total;
}
function sumValues(map) {
  return Object.values(map).reduce((s, v) => s + v, 0);
}
function officeMinutes(day, { lunchMin = DEFAULT_LUNCH_MIN, nowMin } = {}) {
  const b = officeBounds(day, nowMin);
  if (!b) return 0;
  return Math.max(0, b[1] - b[0] - (hasOfficeLunch(day) ? lunchMin : 0));
}
function paidMinutes(day, { lunchMin = DEFAULT_LUNCH_MIN, nowMin } = {}) {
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
function openSegment(day) {
  if (!day || !day.segments || day.segments.length === 0) return null;
  const last = day.segments[day.segments.length - 1];
  return last.end ? null : last;
}
function isAtOffice(day) {
  return !!day && !!day.officeIn && !day.officeOut;
}
function hasAnyData(day) {
  return !!day && (day.segments && day.segments.length > 0 || !!day.officeIn || !!day.officeOut || isLeave(day));
}
function dayStatus(day, { isPast, isToday } = {}) {
  if (!hasAnyData(day)) return "empty";
  if (isLeave(day)) return "leave";
  const running = !!openSegment(day) || isAtOffice(day) || !!day.officeOut && !day.officeIn;
  if (!running) return "done";
  if (isToday) return "open";
  return isPast ? "incomplete" : "open";
}
function dayKind(day, opts = {}) {
  if (!hasAnyData(day)) return null;
  if (isLeave(day)) return "leave";
  if (!day.officeIn) return "home";
  const office = officeMinutes(day, opts);
  const paid = paidMinutes(day, opts);
  return paid > office ? "office+home" : "office";
}

// src/lib/hours2/earned.js
function apportion(weights, total) {
  const keys = Object.keys(weights).filter((k) => weights[k] > 0);
  const wsum = keys.reduce((s, k) => s + weights[k], 0);
  if (wsum === 0) return total === 0 ? {} : null;
  const out = {};
  const fracs = [];
  let assigned = 0;
  for (const k of keys) {
    const exact = total * weights[k] / wsum;
    const fl = Math.floor(exact);
    out[k] = fl;
    assigned += fl;
    fracs.push([k, exact - fl]);
  }
  let rest = total - assigned;
  fracs.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; rest > 0; i++, rest--) out[fracs[i % fracs.length][0]] += 1;
  return out;
}
function earnedByCode(logged, paid, gapMode, pinned = {}) {
  const loggedTotal = sumValues(logged);
  const gap = paid - loggedTotal;
  const earned = { ...logged };
  for (const [k, v] of Object.entries(pinned)) if (v) earned[k] = (earned[k] || 0) + v;
  const rest = gap - sumValues(pinned);
  if (rest === 0) return { earned, gap };
  if (gapMode && gapMode.kind === "single") {
    if (!gapMode.codeId) return { error: "pick a code for the gap", gap };
    earned[gapMode.codeId] = (earned[gapMode.codeId] || 0) + rest;
    return { earned, gap };
  }
  const shares = apportion(logged, rest);
  if (!shares) return { error: "nothing logged to spread the gap over \u2014 put it on one code", gap };
  for (const [k, v] of Object.entries(shares)) earned[k] += v;
  return { earned, gap };
}

// src/lib/hours2/booking.js
var BOOKING_UNIT_MIN = 15;
function proposeBooking({ earned, bank = {}, days, loggedByDay = {}, dayMin = 480, unit = BOOKING_UNIT_MIN }) {
  if (!unit || Math.round(dayMin) % unit !== 0) unit = 1;
  const unitsPerDay = Math.round(dayMin) / unit;
  const bookableDays = days.filter((d) => d.bookable);
  const totalUnits = unitsPerDay * bookableDays.length;
  const codes = /* @__PURE__ */ new Set([...Object.keys(earned), ...Object.keys(bank)]);
  const target = {};
  for (const c of codes) target[c] = Math.max(0, (earned[c] || 0) + (bank[c] || 0));
  const units = apportion(target, totalUnits);
  if (!units || totalUnits === 0) return [];
  const remaining = { ...units };
  const cap = Object.fromEntries(bookableDays.map((d) => [d.date, unitsPerDay]));
  const cells = {};
  const give = (date, code, n) => {
    if (n <= 0) return;
    const key = `${date}|${code}`;
    cells[key] = (cells[key] || 0) + n;
    remaining[code] -= n;
    cap[date] -= n;
  };
  for (const { date } of bookableDays) {
    const logged = loggedByDay[date] || {};
    const order = Object.keys(logged).sort((a, b) => logged[b] - logged[a] || (a < b ? -1 : 1));
    for (const code of order) {
      if (!(code in remaining)) continue;
      const want = Math.round(logged[code] / unit);
      give(date, code, Math.min(want, remaining[code], cap[date]));
    }
  }
  for (const { date } of bookableDays) {
    while (cap[date] > 0) {
      const code = Object.keys(remaining).filter((c) => remaining[c] > 0).sort((a, b) => remaining[b] - remaining[a] || (a < b ? -1 : 1))[0];
      if (!code) break;
      give(date, code, Math.min(remaining[code], cap[date]));
    }
  }
  const lines = [];
  for (const { date } of days) {
    for (const code of Object.keys(units).sort()) {
      const n = cells[`${date}|${code}`];
      if (n) lines.push({ date, codeId: code, minutes: n * unit });
    }
  }
  return lines;
}
function bookedByCode(lines) {
  const out = {};
  for (const l of lines) out[l.codeId] = (out[l.codeId] || 0) + l.minutes;
  return out;
}
function bookedByDay(lines) {
  const out = {};
  for (const l of lines) out[l.date] = (out[l.date] || 0) + l.minutes;
  return out;
}
var hhmm = (min) => {
  const a = Math.abs(min);
  const m = a % 60;
  return `${min < 0 ? "-" : ""}${Math.floor(a / 60)}h${m ? String(m).padStart(2, "0") : ""}`;
};
function validateBooking(lines, days, { dayMin = 480 } = {}) {
  const errors = [];
  const perDay = bookedByDay(lines);
  const known = new Set(days.map((d) => d.date));
  for (const l of lines) {
    if (!known.has(l.date)) errors.push(`${l.date} isn't a workday of this week`);
    if (l.minutes < 0 || !Number.isInteger(l.minutes)) errors.push(`${l.date}: ${l.minutes}m isn't a whole number of minutes`);
  }
  for (const d of days) {
    const got = perDay[d.date] || 0;
    const want = d.bookable ? dayMin : 0;
    if (got !== want) errors.push(`${d.date}: booked ${hhmm(got)}, needs ${hhmm(want)}`);
  }
  return errors;
}

// src/lib/hours2/bank.js
function addInto(target, map, sign = 1) {
  for (const [k, v] of Object.entries(map)) target[k] = (target[k] || 0) + sign * v;
  return target;
}
function isConfirmed(booking) {
  return !!booking && !!booking.confirmedAt;
}
function countsForBank(weekStart, opening) {
  return !opening || !opening.weekStart || weekStart >= opening.weekStart;
}
function sameMap(a, b) {
  const keys = /* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] || 0) !== (b[k] || 0)) return false;
  return true;
}
function isStale(booking, earnedNow) {
  if (!isConfirmed(booking) || !earnedNow) return false;
  return !sameMap(booking.earned || {}, earnedNow);
}

// src/lib/hours2/summary.js
var DEFAULT_SETTINGS = {
  id: "settings",
  bookableWeekMin: 2400,
  lunchMin: 30,
  gapMode: { kind: "proportional" },
  opening: null
  // { weekStart, perCode: { codeId: minutes } }
};
function dayMinutesFor(settings) {
  return Math.round(settings.bookableWeekMin / 5);
}
function summarizeWeek(weekStart, worklog, settings, { todayISO, nowMin } = {}) {
  const lunchMin = settings.lunchMin;
  const dayMin = dayMinutesFor(settings);
  const days = weekDays(weekStart).map((date) => {
    const day = worklog[date] || null;
    const isToday = date === todayISO;
    const opts = { lunchMin, nowMin: isToday ? nowMin : void 0 };
    const logged2 = loggedByCode(day, opts.nowMin);
    return {
      date,
      day,
      isToday,
      weekend: isWeekend(date),
      isFuture: !!todayISO && date > todayISO,
      status: dayStatus(day, { isToday, isPast: !!todayISO && date < todayISO }),
      kind: dayKind(day, opts),
      paid: paidMinutes(day, opts),
      loggedByCode: logged2,
      logged: sumValues(logged2),
      unassigned: unassignedMinutes(day, opts.nowMin),
      leave: !isWeekend(date) && isLeave(day),
      gapCodeId: dayGapCode(day)
    };
  });
  const pinnedGap = {};
  for (const d of days) {
    if (!d.gapCodeId || d.leave) continue;
    const g = d.paid - d.logged;
    if (g) pinnedGap[d.gapCodeId] = (pinnedGap[d.gapCodeId] || 0) + g;
  }
  const loggedTotalByCode = {};
  for (const d of days) addInto(loggedTotalByCode, d.loggedByCode);
  const leaveDays = days.filter((d) => d.leave).length;
  const bookable = settings.bookableWeekMin - leaveDays * dayMin;
  const paid = days.reduce((s, d) => s + d.paid, 0);
  const logged = sumValues(loggedTotalByCode);
  return {
    weekStart,
    days,
    bookable,
    paid,
    logged,
    diff: paid - bookable,
    loggedByCode: loggedTotalByCode,
    pinnedGap,
    loggedByDay: Object.fromEntries(days.map((d) => [d.date, d.loggedByCode])),
    bookingDays: days.filter((d) => !d.weekend).map((d) => ({ date: d.date, bookable: !d.leave })),
    // Days with work that has no code yet — assign before booking.
    unassigned: days.filter((d) => d.unassigned > 0).map((d) => ({ date: d.date, minutes: d.unassigned })),
    incomplete: days.filter((d) => d.status === "incomplete").map((d) => d.date),
    open: days.filter((d) => d.status === "open").map((d) => d.date),
    dayMin
  };
}
function earnedForWeek(summary, gapMode) {
  return earnedByCode(summary.loggedByCode, summary.paid, gapMode, summary.pinnedGap);
}

// src/lib/sync/files.js
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) if (value[k] !== void 0) out[k] = canonicalize(value[k]);
    return out;
  }
  return value;
}
function serializeFile(obj) {
  return JSON.stringify(canonicalize(obj), null, 2) + "\n";
}
var ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function keyedObject(r, key, field) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return "not an object";
  if (String(r[field]) !== key) return `${field} "${r[field]}" doesn't match its key ${key}`;
  return null;
}

// src/lib/sync/hours/validate.js
var HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
var toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function validateDay(day, key, codeIds) {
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
var isText = (v) => typeof v === "string" && v.trim() !== "";
var optional = (v, ok) => v == null || ok(v);
var minutesMap = (m) => !!m && typeof m === "object" && !Array.isArray(m) && Object.values(m).every(Number.isInteger);
var toDate = (iso) => /* @__PURE__ */ new Date(`${iso}T12:00:00Z`);
var weekOf = (iso) => {
  const d = toDate(iso);
  return [...Array(7)].map((_, i) => new Date(d.getTime() + i * 864e5).toISOString().slice(0, 10));
};
function validateBooking2(b, key, codeIds) {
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
  if (!g || !(g.kind === "proportional" || g.kind === "single" && codeIds.has(g.codeId))) return 'gapMode must be { "kind": "proportional" } or { "kind": "single", "codeId": <known code> }';
  if (!minutesMap(b.earned)) return "earned must be { codeId: minutes }";
  if (!optional(b.confirmedAt, Number.isFinite)) return "confirmedAt must be a timestamp (ms)";
  if (!optional(b.bankAfter, minutesMap)) return "bankAfter must be { codeId: minutes }";
  return null;
}

// src/lib/hoursCalc/core.js
function hm(min) {
  if (min == null) return "\u2014";
  const a = Math.abs(Math.round(min));
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `${min < 0 ? "\u2212" : ""}${h}h${String(m).padStart(2, "0")}`;
}
var signed = (min) => min > 0 ? `+${hm(min)}` : hm(min);
var pad = (s, n) => String(s).padEnd(n);
var lpad = (s, n) => String(s).padStart(n);
var clean = (map) => Object.fromEntries(Object.entries(map).filter(([, v]) => v));
function makeContext(data, { todayISO, nowMin }) {
  const settings = { ...DEFAULT_SETTINGS, ...data.settings || {} };
  const projects = Object.fromEntries((data.projects || []).map((p) => [p.id, p]));
  const codes = data.codes || [];
  const codeById = Object.fromEntries(codes.map((c) => [c.id, c]));
  const label = (id) => {
    const c = codeById[id];
    if (!c) return `? (${id})`;
    return `${projects[c.projectId]?.name || "?"} \xB7 ${c.name}${c.code ? ` [${c.code}]` : ""}${c.archived ? " (archived)" : ""}`;
  };
  return {
    settings,
    codes,
    codeById,
    label,
    worklog: Object.fromEntries((data.days || []).map((d) => [d.date, d])),
    bookings: Object.fromEntries((data.bookings || []).map((b) => [b.weekStart, b])),
    todayISO,
    nowMin
  };
}
var gapModeOf = (ctx, gap) => {
  if (!gap) return ctx.settings.gapMode || { kind: "proportional" };
  if (typeof gap === "object") return gap;
  return gap === "proportional" ? { kind: "proportional" } : { kind: "single", codeId: gap };
};
function bankBefore(ctx, weekStart) {
  const earlier = Object.values(ctx.bookings).filter((b) => isConfirmed(b) && b.weekStart < weekStart).sort((a, b) => a.weekStart < b.weekStart ? -1 : 1);
  let start = -1;
  for (let i = earlier.length - 1; i >= 0; i--)
    if (earlier[i].bankAfter) {
      start = i;
      break;
    }
  const opening = ctx.settings.opening;
  const bank = start >= 0 ? { ...earlier[start].bankAfter } : addInto({}, opening?.perCode || {});
  for (const b of earlier.slice(start + 1)) {
    if (!countsForBank(b.weekStart, opening)) continue;
    addInto(bank, b.earned || {});
    addInto(bank, bookedByCode(b.lines || []), -1);
  }
  const basis = start >= 0 ? `the bank after the booking of ${weekLabel(earlier[start].weekStart)}` + (earlier.length - 1 - start ? ` plus ${earlier.length - 1 - start} later booking(s)` : "") : earlier.length ? `the opening balance plus ${earlier.length} booking(s) \u2014 correct only if every booking file before this week is in the data folder` : opening ? "the opening balance (no earlier booking found \u2014 correct only if there is none)" : "zero (no opening balance and no earlier booking found)";
  return { bank: clean(bank), basis };
}
function bankAfterWeek(ctx, weekStart, before, earned, lines) {
  if (!countsForBank(weekStart, ctx.settings.opening)) return { ...before };
  return clean(addInto(addInto({ ...before }, earned), bookedByCode(lines), -1));
}
function weekReport(ctx, dateISO, gap) {
  const weekStart = weekStartOf(dateISO || ctx.todayISO);
  const s = summarizeWeek(weekStart, ctx.worklog, ctx.settings, { todayISO: ctx.todayISO, nowMin: ctx.nowMin });
  const booking = ctx.bookings[weekStart] || null;
  const confirmed = isConfirmed(booking);
  const gapMode = confirmed ? booking.gapMode : gapModeOf(ctx, gap);
  const earnedRes = earnedForWeek(s, gapMode);
  const { bank, basis } = bankBefore(ctx, weekStart);
  const problems = [];
  for (const d of weekDays(weekStart)) {
    const day = ctx.worklog[d];
    if (!day) continue;
    const err = validateDay(day, d, new Set(ctx.codes.map((c) => c.id)));
    if (err) problems.push(`${dayLabel(d)}: ${err}`);
  }
  for (const d of s.incomplete) problems.push(`${dayLabel(d)}: in the office without a departure time, or a segment left running \u2014 fix it before booking`);
  for (const u of s.unassigned) problems.push(`${dayLabel(u.date)}: ${hm(u.minutes)} of work has no code yet \u2014 assign it before booking`);
  if (earnedRes.error) problems.push(earnedRes.error);
  return {
    weekStart,
    week: weekLabel(weekStart),
    status: confirmed ? isStale(booking, earnedRes.earned) ? "booked, but the log changed since \u2014 re-book to update the bank" : "booked" : "not booked",
    gapMode,
    bookable: s.bookable,
    paid: s.paid,
    logged: s.logged,
    diff: s.diff,
    running: s.open,
    days: s.days.filter((d) => !d.weekend || d.day).map((d) => ({
      date: d.date,
      kind: d.kind,
      office: d.day?.officeIn ? `${d.day.officeIn}\u2013${d.day.officeOut || "\u2026"}` : null,
      paid: d.paid,
      logged: d.logged,
      noCode: d.unassigned,
      timeline: !!d.day?.timeline
    })),
    loggedByCode: s.loggedByCode,
    earned: earnedRes.earned || null,
    booked: confirmed ? bookedByCode(booking.lines || []) : null,
    bankBefore: bank,
    bankBasis: basis,
    bankAfter: confirmed ? bankAfterWeek(ctx, weekStart, bank, booking.earned || {}, booking.lines || []) : null,
    problems,
    summary: s
  };
}
function formatWeek(r, ctx) {
  const out = [];
  out.push(`${r.week} \u2014 ${r.status}`);
  out.push(`bookable ${hm(r.bookable)} \xB7 paid ${hm(r.paid)} \xB7 logged ${hm(r.logged)} \xB7 paid \u2212 bookable ${signed(r.diff)}${r.running.length ? " \xB7 today is still running (counted up to now)" : ""}`);
  out.push("");
  out.push(`${pad("day", 8)}${pad("kind", 13)}${pad("office", 13)}${lpad("paid", 7)}${lpad("logged", 8)}${lpad("no code", 9)}`);
  for (const d of r.days)
    out.push(`${pad(dayLabel(d.date), 8)}${pad(d.kind || "\u2014", 13)}${pad(d.office || "", 13)}${lpad(hm(d.paid), 7)}${lpad(hm(d.logged), 8)}${lpad(d.noCode ? hm(d.noCode) : "", 9)}${d.timeline ? "  \u25C6 timeline" : ""}`);
  out.push("");
  const ids = /* @__PURE__ */ new Set([...Object.keys(r.loggedByCode), ...Object.keys(r.earned || {}), ...Object.keys(r.bankBefore), ...Object.keys(r.booked || {})]);
  out.push(`${pad("code", 36)}${lpad("logged", 8)}${lpad("earned", 8)}${r.booked ? lpad("booked", 8) : ""}${lpad("bank in", 9)}${r.bankAfter ? lpad("bank out", 10) : ""}`);
  for (const id of [...ids].sort((a, b) => ctx.label(a).localeCompare(ctx.label(b))))
    out.push(
      `${pad(ctx.label(id).slice(0, 35), 36)}${lpad(hm(r.loggedByCode[id] || 0), 8)}${lpad(r.earned ? hm(r.earned[id] || 0) : "\u2014", 8)}${r.booked ? lpad(hm(r.booked[id] || 0), 8) : ""}${lpad(signed(r.bankBefore[id] || 0), 9)}${r.bankAfter ? lpad(signed(r.bankAfter[id] || 0), 10) : ""}`
    );
  out.push(`earned splits the unlogged gap ${r.gapMode.kind === "single" ? `onto ${ctx.label(r.gapMode.codeId)}` : "over the codes by their logged share"}.`);
  out.push(`bank in = ${r.bankBasis}. Total ${signed(sumValues(r.bankBefore))}.`);
  if (r.problems.length) {
    out.push("");
    out.push("problems:");
    for (const p of r.problems) out.push(`  ! ${p}`);
  }
  return out.join("\n");
}
function dayReport(ctx, date) {
  const day = ctx.worklog[date] || null;
  const isToday = date === ctx.todayISO;
  const nowMin = isToday ? ctx.nowMin : void 0;
  const error = day ? validateDay(day, date, new Set(ctx.codes.map((c) => c.id))) : null;
  const toMin2 = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return {
    date,
    exists: !!day,
    error,
    office: day?.officeIn ? { in: day.officeIn, out: day.officeOut || null, lunch: day.officeLunch !== false } : null,
    leave: isLeave(day),
    paid: day ? paidMinutes(day, { lunchMin: ctx.settings.lunchMin, nowMin }) : 0,
    loggedByCode: day ? loggedByCode(day, nowMin) : {},
    noCode: day ? unassignedMinutes(day, nowMin) : 0,
    segments: (day?.segments || []).map((s) => ({
      ...s,
      minutes: s.end ? toMin2(s.end) - toMin2(s.start) : nowMin != null ? Math.max(0, nowMin - toMin2(s.start)) : null
    })),
    note: day?.note || null,
    timeline: day?.timeline || null
  };
}
function formatDay(r, ctx) {
  const out = [];
  out.push(`${dayLabel(r.date)} ${r.date}${r.exists ? "" : " \u2014 no day file yet"}${r.leave ? " \u2014 leave" : ""}`);
  if (r.error) out.push(`! invalid: ${r.error}`);
  if (r.office) out.push(`office ${r.office.in}\u2013${r.office.out || "\u2026"}${r.office.lunch ? ` (\u2212${ctx.settings.lunchMin}m lunch)` : " (no lunch deduction)"}`);
  else if (r.exists && !r.leave) out.push("home day: only logged work is paid");
  for (const s of r.segments) {
    const what = s.codeId ? ctx.label(s.codeId) : s.unassigned ? "NO CODE YET" : "break";
    out.push(`  ${s.start}\u2013${s.end || "\u2026  "} ${lpad(s.minutes == null ? "" : hm(s.minutes), 6)}  ${what}${s.note ? ` \u2014 ${s.note}` : ""}`);
  }
  const logged = sumValues(r.loggedByCode);
  out.push(`paid ${hm(r.paid)} \xB7 logged ${hm(logged)}${r.noCode ? ` \xB7 no code ${hm(r.noCode)}` : ""} \xB7 unlogged gap ${signed(r.paid - logged - r.noCode)}`);
  if (r.note) out.push(`note: ${r.note}`);
  if (r.timeline) out.push(`timeline by ${r.timeline.by || "claude"} at ${r.timeline.at || "?"}: ${r.timeline.summary || ""}`);
  return out.join("\n");
}
function notOver(ctx, r) {
  const out = [];
  const future = r.summary.days.filter((d) => !d.weekend && d.isFuture && !d.leave).map((d) => dayLabel(d.date));
  if (future.length) out.push(`the week isn't over yet (${future.join(", ")} still to come)`);
  for (const d of r.running) out.push(`${dayLabel(d)} is still running \u2014 set the office departure time or end the open segment first`);
  return out;
}
var lineKey = (l) => `${l.date}|${l.codeId}|${l.label || ""}`;
var sortLines = (lines) => [...lines].sort((a, b) => lineKey(a) < lineKey(b) ? -1 : 1);
function suggestBooking(ctx, dateISO, gap) {
  const r = weekReport(ctx, dateISO, gap);
  const blocked = [...r.problems, ...notOver(ctx, r)];
  if (ctx.bookings[r.weekStart]?.confirmedAt) blocked.push(`${r.week} is already booked \u2014 use book with --rebook to replace it`);
  const lines = r.earned ? proposeBooking({ earned: r.earned, bank: r.bankBefore, days: r.summary.bookingDays, loggedByDay: r.summary.loggedByDay, dayMin: r.summary.dayMin }) : [];
  return {
    ...r,
    lines,
    bankAfter: r.earned ? bankAfterWeek(ctx, r.weekStart, r.bankBefore, r.earned, lines) : null,
    blocked,
    draft: { weekStart: r.weekStart, gapMode: r.gapMode, lines }
  };
}
function formatLines(lines, weekStart, ctx) {
  const days = weekDays(weekStart).slice(0, 5);
  const rows = /* @__PURE__ */ new Map();
  for (const l of lines) {
    const k = `${l.codeId}|${l.label || ""}`;
    if (!rows.has(k)) rows.set(k, { codeId: l.codeId, label: l.label || null, cells: {} });
    rows.get(k).cells[l.date] = (rows.get(k).cells[l.date] || 0) + l.minutes;
  }
  const out = [];
  out.push(`${pad("code", 36)}${days.map((d) => lpad(dayLabel(d).split(" ")[0], 7)).join("")}${lpad("total", 8)}`);
  for (const row of [...rows.values()].sort((a, b) => (ctx.label(a.codeId) + (a.label || "")).localeCompare(ctx.label(b.codeId) + (b.label || "")))) {
    const name = `${ctx.label(row.codeId)}${row.label ? ` as ${row.label}` : ""}`;
    out.push(`${pad(name.slice(0, 35), 36)}${days.map((d) => lpad(row.cells[d] ? hm(row.cells[d]) : "\xB7", 7)).join("")}${lpad(hm(sumValues(row.cells)), 8)}`);
  }
  const perDay = bookedByDay(lines);
  out.push(`${pad("day total", 36)}${days.map((d) => lpad(hm(perDay[d] || 0), 7)).join("")}${lpad(hm(sumValues(perDay)), 8)}`);
  const notes = sortLines(lines).filter((l) => l.note);
  for (const l of notes) out.push(`  note ${dayLabel(l.date)} \xB7 ${ctx.label(l.codeId)}${l.label ? ` as ${l.label}` : ""}: ${l.note}`);
  return out.join("\n");
}
function draftJSON(d) {
  const rows = d.lines.map((l) => `    ${JSON.stringify(l)}`).join(",\n");
  return `{
  "weekStart": ${JSON.stringify(d.weekStart)},
  "gapMode": ${JSON.stringify(d.gapMode)},
  "lines": [${rows ? `
${rows}
  ` : ""}]
}`;
}
function formatSuggestion(r, ctx) {
  const out = [`Suggested booking \u2014 ${r.week}`, ""];
  out.push(formatLines(r.lines, r.weekStart, ctx));
  out.push("");
  out.push(formatBank(r.earned || {}, r.lines, r.bankBefore, r.bankAfter || {}, ctx));
  out.push(`bank in = ${r.bankBasis}.`);
  if (r.blocked.length) {
    out.push("", "can't be booked yet:");
    for (const p of r.blocked) out.push(`  ! ${p}`);
  }
  out.push("", "draft (edit the lines, save as a file, then run: book <file>):", draftJSON(r.draft));
  return out.join("\n");
}
function formatBank(earned, lines, before, after, ctx) {
  const booked = bookedByCode(lines);
  const ids = /* @__PURE__ */ new Set([...Object.keys(earned), ...Object.keys(booked), ...Object.keys(before), ...Object.keys(after)]);
  const out = [`${pad("code", 36)}${lpad("bank in", 9)}${lpad("earned", 8)}${lpad("booked", 8)}${lpad("bank out", 10)}`];
  for (const id of [...ids].sort((a, b) => ctx.label(a).localeCompare(ctx.label(b))))
    out.push(`${pad(ctx.label(id).slice(0, 35), 36)}${lpad(signed(before[id] || 0), 9)}${lpad(hm(earned[id] || 0), 8)}${lpad(hm(booked[id] || 0), 8)}${lpad(signed(after[id] || 0), 10)}`);
  out.push(`${pad("total", 36)}${lpad(signed(sumValues(before)), 9)}${lpad(hm(sumValues(earned)), 8)}${lpad(hm(sumValues(booked)), 8)}${lpad(signed(sumValues(after)), 10)}`);
  return out.join("\n");
}
var bookingPath = (weekStart) => `hours/bookings/${weekStart.slice(0, 4)}/${weekStart}.json`;
function book(ctx, draft, { now = Date.now(), rebook = false } = {}) {
  const errors = [];
  if (!draft || typeof draft !== "object" || !Array.isArray(draft.lines)) return { errors: ["the draft needs weekStart and a lines list"] };
  const weekStart = weekStartOf(draft.weekStart || draft.lines[0]?.date || ctx.todayISO);
  if (draft.weekStart && draft.weekStart !== weekStart) errors.push(`weekStart ${draft.weekStart} isn't a Monday (that week starts ${weekStart})`);
  const r = weekReport(ctx, weekStart, draft.gapMode);
  errors.push(...r.problems, ...notOver(ctx, r));
  const existing = ctx.bookings[weekStart];
  if (isConfirmed(existing) && !rebook) errors.push(`${r.week} is already booked \u2014 run with --rebook to replace that booking`);
  if (rebook) {
    const later = Object.values(ctx.bookings).filter((b) => isConfirmed(b) && b.weekStart > weekStart);
    if (later.length) errors.push(`later weeks are booked too (${later.map((b) => b.weekStart).join(", ")}) \u2014 only the latest booked week can be re-booked`);
  }
  const lines = [];
  const seen = /* @__PURE__ */ new Set();
  for (const [i, l0] of draft.lines.entries()) {
    const at = `line ${i + 1}`;
    if (!l0 || typeof l0 !== "object") {
      errors.push(`${at}: not an object`);
      continue;
    }
    const l = { date: l0.date, codeId: l0.codeId, minutes: l0.minutes };
    if (l0.label != null && String(l0.label).trim()) l.label = String(l0.label).trim();
    if (l0.note != null && String(l0.note).trim()) l.note = String(l0.note).trim();
    const code = ctx.codeById[l.codeId];
    if (!code) errors.push(`${at}: codeId "${l.codeId}" isn't in codes.json`);
    else if (code.archived) errors.push(`${at}: ${ctx.label(l.codeId)} is archived`);
    if (!Number.isInteger(l.minutes) || l.minutes < 0) errors.push(`${at}: minutes must be whole minutes`);
    else if (l.minutes % BOOKING_UNIT_MIN) errors.push(`${at}: ${hm(l.minutes)} isn't whole quarter hours`);
    if (l.label && code && !(code.labels || []).some((x) => x.label === l.label))
      errors.push(`${at}: "${l.label}" isn't a label of ${ctx.label(l.codeId)}${code.labels?.length ? ` (allowed: ${code.labels.map((x) => x.label).join(", ")})` : " (it has none)"}`);
    if (seen.has(lineKey(l))) errors.push(`${at}: a second line for ${dayLabel(l.date)} \xB7 ${ctx.label(l.codeId)}${l.label ? ` as ${l.label}` : ""} \u2014 merge them`);
    seen.add(lineKey(l));
    if (l.minutes > 0) lines.push(l);
  }
  const perLabel = {};
  for (const l of lines) if (l.label) perLabel[`${l.codeId}|${l.label}`] = (perLabel[`${l.codeId}|${l.label}`] || 0) + l.minutes;
  for (const [k, total] of Object.entries(perLabel)) {
    const [codeId, label] = k.split("|");
    const max = (ctx.codeById[codeId]?.labels || []).find((x) => x.label === label)?.maxWeekMin;
    if (max && total > max) errors.push(`${label} on ${ctx.label(codeId)}: ${hm(total)} booked, at most ${hm(max)} a week`);
  }
  errors.push(...validateBooking(lines, r.summary.bookingDays, { dayMin: r.summary.dayMin }).map((e) => e.replace(/^(\d{4}-\d{2}-\d{2})/, (d) => dayLabel(d))));
  if (!r.earned) return { errors, report: r };
  const booking = {
    weekStart,
    lines: sortLines(lines),
    gapMode: r.gapMode.kind === "single" ? { kind: "single", codeId: r.gapMode.codeId } : { kind: "proportional" },
    earned: r.earned,
    bankAfter: bankAfterWeek(ctx, weekStart, r.bankBefore, r.earned, lines),
    confirmedAt: now,
    by: "claude"
  };
  const shape = validateBooking2(booking, weekStart, new Set(ctx.codes.map((c) => c.id)));
  if (shape) errors.push(shape);
  return { errors, booking, path: bookingPath(weekStart), content: serializeFile(booking), report: r, replaces: !!existing };
}
function formatBook(res, ctx) {
  const r = res.report;
  const out = [];
  if (res.errors.length) {
    out.push(`NOT VALID \u2014 ${r ? r.week : "booking"}; nothing to write:`);
    for (const e of res.errors) out.push(`  ! ${e}`);
    if (!res.booking) return out.join("\n");
    out.push("");
  } else out.push(`OK \u2014 booking for ${r.week} is valid.`, "");
  out.push(formatLines(res.booking.lines, res.booking.weekStart, ctx));
  out.push("");
  out.push(formatBank(res.booking.earned, res.booking.lines, r.bankBefore, res.booking.bankAfter, ctx));
  out.push(`bank in = ${r.bankBasis}.`);
  if (res.errors.length) return out.join("\n");
  out.push("");
  out.push(`After the owner confirms, ${res.replaces ? "update" : "create"} ${res.path} with exactly this content:`);
  out.push("<<<FILE");
  out.push(res.content.trimEnd());
  out.push("FILE>>>");
  return out.join("\n");
}
function formatBankNow(ctx) {
  const { bank, basis } = bankBefore(ctx, "9999-12-31");
  const out = [`Bank per code after the last booked week (${basis}):`];
  for (const id of Object.keys(bank).sort((a, b) => ctx.label(a).localeCompare(ctx.label(b)))) out.push(`  ${pad(ctx.label(id), 40)}${lpad(signed(bank[id]), 9)}`);
  out.push(`  ${pad("total", 40)}${lpad(signed(sumValues(bank)), 9)}`);
  return out.join("\n");
}
function formatCodes(ctx) {
  const out = ["Booking codes (id \u2014 label):"];
  for (const c of [...ctx.codes].sort((a, b) => ctx.label(a.id).localeCompare(ctx.label(b.id)))) {
    out.push(`  ${c.id} \u2014 ${ctx.label(c.id)}`);
    for (const l of c.labels || []) out.push(`      label "${l.label}"${l.name ? ` (${l.name})` : ""}${l.maxWeekMin ? `, at most ${hm(l.maxWeekMin)} a week` : ""}`);
  }
  return out.join("\n");
}

// src/lib/hoursCalc/main.js
var USAGE = `Hours calculator \u2014 run from a folder holding a copy of the data project's hours/ files.

  node hours.mjs week [date]             the week holding date (default: this week)
  node hours.mjs day [date]              one day: segments, paid, logged (default: today)
  node hours.mjs suggest [date] [--gap proportional|<codeId>]
                                         a booking suggestion plus an editable draft
  node hours.mjs book <draft.json> [--rebook] [--write]
                                         check a draft; prints the booking file to write
                                         (--write also saves it in the data folder)
  node hours.mjs bank                    the bank per code after the last booked week
  node hours.mjs codes                   booking codes, ids and their labels

Options: --data <folder> (default: ./hours if it exists, else .), --json,
         --today YYYY-MM-DD and --now HH:MM (default: the clock in Europe/Amsterdam).`;
function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json" || a === "--rebook" || a === "--write" || a === "--help" || a === "-h") opts[a.replace(/^-+/, "")] = true;
    else if (a.startsWith("--")) {
      const [k, v] = a.includes("=") ? a.slice(2).split(/=(.*)/s) : [a.slice(2), argv[++i]];
      if (v === void 0) throw new Error(`${a} needs a value`);
      opts[k] = v;
    } else opts._.push(a);
  }
  return opts;
}
var readJSON = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file}: ${e.message}`);
  }
};
var records = (obj) => Array.isArray(obj) ? obj : obj && typeof obj === "object" ? Object.values(obj) : [];
var jsonFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".json")).map((f) => path.join(dir, f));
};
function loadData(dir) {
  const file = (n) => path.join(dir, n);
  const opt = (n) => fs.existsSync(file(n)) ? readJSON(file(n)) : null;
  const settingsFile = opt("settings.json");
  const single = (sub, key) => jsonFiles(file(sub)).map((f) => ({ f, r: readJSON(f) })).map(({ f, r }) => r && r[key] ? r : { ...r, [key]: path.basename(f, ".json") });
  const byKey = (list, key) => Object.values(Object.fromEntries(list.map((r) => [r[key], r])));
  const days = byKey([...jsonFiles(file("worklog")).flatMap((f) => records(readJSON(f))), ...single("days", "date")], "date");
  const bookings = byKey([...records(opt("bookings.json")), ...single("bookings", "weekStart")], "weekStart");
  const codes = records(opt("codes.json"));
  if (!codes.length) throw new Error(`no codes.json in ${path.resolve(dir)} \u2014 run from (or pass --data) a copy of the data project's hours/ folder`);
  return {
    codes,
    projects: records(opt("projects.json")),
    settings: settingsFile ? settingsFile.id ? settingsFile : records(settingsFile)[0] || null : null,
    days,
    bookings
  };
}
function clockIn(timeZone, date = /* @__PURE__ */ new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map((p) => [p.type, p.value])
  );
  return { todayISO: `${parts.year}-${parts.month}-${parts.day}`, nowMin: Number(parts.hour) * 60 + Number(parts.minute) };
}
var ISO = /^\d{4}-\d{2}-\d{2}$/;
var dateArg = (v, fallback) => {
  if (v == null) return fallback;
  if (!ISO.test(v)) throw new Error(`"${v}" isn't a date (YYYY-MM-DD)`);
  return v;
};
function run(argv, { out = (s) => process.stdout.write(s + "\n"), now = /* @__PURE__ */ new Date() } = {}) {
  const opts = parseArgs(argv);
  const [cmd, arg] = opts._;
  if (!cmd || opts.help || opts.h) {
    out(USAGE);
    return 0;
  }
  const dir = opts.data || (fs.existsSync("hours/codes.json") ? "hours" : ".");
  const data = loadData(dir);
  const clock = clockIn(opts.tz || data.settings?.timeZone || "Europe/Amsterdam", now);
  if (opts.today) clock.todayISO = dateArg(opts.today);
  if (opts.now) {
    if (!/^\d{2}:\d{2}$/.test(opts.now)) throw new Error("--now must be HH:MM");
    clock.nowMin = Number(opts.now.slice(0, 2)) * 60 + Number(opts.now.slice(3));
  }
  const ctx = makeContext(data, clock);
  const json = (v) => out(JSON.stringify(v, (k, x) => k === "summary" ? void 0 : x, 2));
  switch (cmd) {
    case "week": {
      const r = weekReport(ctx, dateArg(arg, ctx.todayISO), opts.gap);
      opts.json ? json(r) : out(formatWeek(r, ctx));
      return 0;
    }
    case "day": {
      const r = dayReport(ctx, dateArg(arg, ctx.todayISO));
      opts.json ? json(r) : out(formatDay(r, ctx));
      return r.error ? 1 : 0;
    }
    case "suggest": {
      const r = suggestBooking(ctx, dateArg(arg, ctx.todayISO), opts.gap);
      opts.json ? json(r) : out(formatSuggestion(r, ctx));
      return 0;
    }
    case "book": {
      if (!arg) throw new Error("book needs the draft file: node hours.mjs book draft.json");
      const draft = readJSON(arg === "-" ? 0 : arg);
      const res = book(ctx, draft, { now: now.getTime(), rebook: !!opts.rebook });
      opts.json ? json({ ok: !res.errors.length, errors: res.errors, path: res.path, booking: res.booking }) : out(formatBook(res, ctx));
      if (res.errors.length) return 1;
      if (opts.write) {
        const file = path.join(dir, res.path.replace(/^hours\//, ""));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, res.content);
        if (!opts.json) out(`saved ${file}`);
      }
      return 0;
    }
    case "bank": {
      opts.json ? json(bankBefore(ctx, "9999-12-31")) : out(formatBankNow(ctx));
      return 0;
    }
    case "codes": {
      opts.json ? json(data.codes) : out(formatCodes(ctx));
      return 0;
    }
    default:
      throw new Error(`unknown command "${cmd}"

${USAGE}`);
  }
}
function cli() {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`error: ${e.message}
`);
    process.exitCode = 2;
  }
}

// src/lib/hoursCalc/cli.js
cli();
