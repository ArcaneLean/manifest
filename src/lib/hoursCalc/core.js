// The Hours calculator Claude runs (tools/hours.mjs in the data project) —
// see ARCHITECTURE.md §6.2 ("Hours with Claude"). Pure: the data in, reports
// and the booking file out. It's the app's own Hours math (lib/hours2), so
// what Claude reports always matches what the app shows.
import { summarizeWeek, earnedForWeek, DEFAULT_SETTINGS } from "../hours2/summary.js";
import { weekStartOf, weekDays, weekLabel, dayLabel, isoWeekNumber } from "../hours2/week.js";
import { proposeBooking, validateBooking as checkDayTotals, bookedByCode, bookedByDay, BOOKING_UNIT_MIN } from "../hours2/booking.js";
import { addInto, isConfirmed, countsForBank, isStale } from "../hours2/bank.js";
import { paidMinutes, loggedByCode, unassignedMinutes, sumValues, isLeave } from "../hours2/day.js";
import { validateDay, validateBooking as checkBookingShape } from "../sync/hours/validate.js";
import { serializeFile } from "../sync/files.js";

// ---------- formatting ----------

export function hm(min) {
  if (min == null) return "—";
  const a = Math.abs(Math.round(min));
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `${min < 0 ? "−" : ""}${h}h${String(m).padStart(2, "0")}`;
}
const signed = (min) => (min > 0 ? `+${hm(min)}` : hm(min));
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const clean = (map) => Object.fromEntries(Object.entries(map).filter(([, v]) => v));

// ---------- context ----------

// data: { codes: [], projects: [], settings: row|null, days: [], bookings: [] }
export function makeContext(data, { todayISO, nowMin }) {
  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  const projects = Object.fromEntries((data.projects || []).map((p) => [p.id, p]));
  const codes = data.codes || [];
  const codeById = Object.fromEntries(codes.map((c) => [c.id, c]));
  const label = (id) => {
    const c = codeById[id];
    if (!c) return `? (${id})`;
    return `${projects[c.projectId]?.name || "?"} · ${c.name}${c.code ? ` [${c.code}]` : ""}${c.archived ? " (archived)" : ""}`;
  };
  return {
    settings,
    codes,
    codeById,
    label,
    worklog: Object.fromEntries((data.days || []).map((d) => [d.date, d])),
    bookings: Object.fromEntries((data.bookings || []).map((b) => [b.weekStart, b])),
    todayISO,
    nowMin,
  };
}

const gapModeOf = (ctx, gap) => {
  if (!gap) return ctx.settings.gapMode || { kind: "proportional" };
  if (typeof gap === "object") return gap;
  return gap === "proportional" ? { kind: "proportional" } : { kind: "single", codeId: gap };
};

// ---------- bank ----------

// The bank per code at the start of `weekStart`. Every booking written by
// this tool stores `bankAfter`, so the latest one before the week is
// enough; older bookings without it are summed from the opening balance.
export function bankBefore(ctx, weekStart) {
  const earlier = Object.values(ctx.bookings)
    .filter((b) => isConfirmed(b) && b.weekStart < weekStart)
    .sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1));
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
  const basis =
    start >= 0
      ? `the bank after the booking of ${weekLabel(earlier[start].weekStart)}` + (earlier.length - 1 - start ? ` plus ${earlier.length - 1 - start} later booking(s)` : "")
      : earlier.length
        ? `the opening balance plus ${earlier.length} booking(s) — correct only if every booking file before this week is in the data folder`
        : opening
          ? "the opening balance (no earlier booking found — correct only if there is none)"
          : "zero (no opening balance and no earlier booking found)";
  return { bank: clean(bank), basis };
}

export function bankAfterWeek(ctx, weekStart, before, earned, lines) {
  if (!countsForBank(weekStart, ctx.settings.opening)) return { ...before };
  return clean(addInto(addInto({ ...before }, earned), bookedByCode(lines), -1));
}

// ---------- week ----------

export function weekReport(ctx, dateISO, gap) {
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
  for (const d of s.incomplete) problems.push(`${dayLabel(d)}: in the office without a departure time, or a segment left running — fix it before booking`);
  for (const u of s.unassigned) problems.push(`${dayLabel(u.date)}: ${hm(u.minutes)} of work has no code yet — assign it before booking`);
  if (earnedRes.error) problems.push(earnedRes.error);
  return {
    weekStart,
    week: weekLabel(weekStart),
    status: confirmed ? (isStale(booking, earnedRes.earned) ? "booked, but the log changed since — re-book to update the bank" : "booked") : "not booked",
    gapMode,
    bookable: s.bookable,
    paid: s.paid,
    logged: s.logged,
    diff: s.diff,
    running: s.open,
    days: s.days
      .filter((d) => !d.weekend || d.day)
      .map((d) => ({
        date: d.date,
        kind: d.kind,
        office: d.day?.officeIn ? `${d.day.officeIn}–${d.day.officeOut || "…"}` : null,
        paid: d.paid,
        logged: d.logged,
        noCode: d.unassigned,
        timeline: !!d.day?.timeline,
      })),
    loggedByCode: s.loggedByCode,
    earned: earnedRes.earned || null,
    booked: confirmed ? bookedByCode(booking.lines || []) : null,
    bankBefore: bank,
    bankBasis: basis,
    bankAfter: confirmed ? bankAfterWeek(ctx, weekStart, bank, booking.earned || {}, booking.lines || []) : null,
    problems,
    summary: s,
  };
}

export function formatWeek(r, ctx) {
  const out = [];
  out.push(`${r.week} — ${r.status}`);
  out.push(`bookable ${hm(r.bookable)} · paid ${hm(r.paid)} · logged ${hm(r.logged)} · paid − bookable ${signed(r.diff)}${r.running.length ? " · today is still running (counted up to now)" : ""}`);
  out.push("");
  out.push(`${pad("day", 8)}${pad("kind", 13)}${pad("office", 13)}${lpad("paid", 7)}${lpad("logged", 8)}${lpad("no code", 9)}`);
  for (const d of r.days)
    out.push(`${pad(dayLabel(d.date), 8)}${pad(d.kind || "—", 13)}${pad(d.office || "", 13)}${lpad(hm(d.paid), 7)}${lpad(hm(d.logged), 8)}${lpad(d.noCode ? hm(d.noCode) : "", 9)}${d.timeline ? "  ◆ timeline" : ""}`);
  out.push("");
  const ids = new Set([...Object.keys(r.loggedByCode), ...Object.keys(r.earned || {}), ...Object.keys(r.bankBefore), ...Object.keys(r.booked || {})]);
  out.push(`${pad("code", 36)}${lpad("logged", 8)}${lpad("earned", 8)}${r.booked ? lpad("booked", 8) : ""}${lpad("bank in", 9)}${r.bankAfter ? lpad("bank out", 10) : ""}`);
  for (const id of [...ids].sort((a, b) => ctx.label(a).localeCompare(ctx.label(b))))
    out.push(
      `${pad(ctx.label(id).slice(0, 35), 36)}${lpad(hm(r.loggedByCode[id] || 0), 8)}${lpad(r.earned ? hm(r.earned[id] || 0) : "—", 8)}${r.booked ? lpad(hm(r.booked[id] || 0), 8) : ""}${lpad(signed(r.bankBefore[id] || 0), 9)}${r.bankAfter ? lpad(signed(r.bankAfter[id] || 0), 10) : ""}`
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

// ---------- day ----------

export function dayReport(ctx, date) {
  const day = ctx.worklog[date] || null;
  const isToday = date === ctx.todayISO;
  const nowMin = isToday ? ctx.nowMin : undefined;
  const error = day ? validateDay(day, date, new Set(ctx.codes.map((c) => c.id))) : null;
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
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
      minutes: s.end ? toMin(s.end) - toMin(s.start) : nowMin != null ? Math.max(0, nowMin - toMin(s.start)) : null,
    })),
    note: day?.note || null,
    timeline: day?.timeline || null,
  };
}

export function formatDay(r, ctx) {
  const out = [];
  out.push(`${dayLabel(r.date)} ${r.date}${r.exists ? "" : " — no day file yet"}${r.leave ? " — leave" : ""}`);
  if (r.error) out.push(`! invalid: ${r.error}`);
  if (r.office) out.push(`office ${r.office.in}–${r.office.out || "…"}${r.office.lunch ? ` (−${ctx.settings.lunchMin}m lunch)` : " (no lunch deduction)"}`);
  else if (r.exists && !r.leave) out.push("home day: only logged work is paid");
  for (const s of r.segments) {
    const what = s.codeId ? ctx.label(s.codeId) : s.unassigned ? "NO CODE YET" : "break";
    out.push(`  ${s.start}–${s.end || "…  "} ${lpad(s.minutes == null ? "" : hm(s.minutes), 6)}  ${what}${s.note ? ` — ${s.note}` : ""}`);
  }
  const logged = sumValues(r.loggedByCode);
  out.push(`paid ${hm(r.paid)} · logged ${hm(logged)}${r.noCode ? ` · no code ${hm(r.noCode)}` : ""} · unlogged gap ${signed(r.paid - logged - r.noCode)}`);
  if (r.note) out.push(`note: ${r.note}`);
  if (r.timeline) out.push(`timeline by ${r.timeline.by || "claude"} at ${r.timeline.at || "?"}: ${r.timeline.summary || ""}`);
  return out.join("\n");
}

// ---------- booking ----------

// A week is booked once it's done: no workday still to come, nothing running.
function notOver(ctx, r) {
  const out = [];
  const future = r.summary.days.filter((d) => !d.weekend && d.isFuture && !d.leave).map((d) => dayLabel(d.date));
  if (future.length) out.push(`the week isn't over yet (${future.join(", ")} still to come)`);
  for (const d of r.running) out.push(`${dayLabel(d)} is still running — set the office departure time or end the open segment first`);
  return out;
}

const lineKey = (l) => `${l.date}|${l.codeId}|${l.label || ""}`;
const sortLines = (lines) => [...lines].sort((a, b) => (lineKey(a) < lineKey(b) ? -1 : 1));

export function suggestBooking(ctx, dateISO, gap) {
  const r = weekReport(ctx, dateISO, gap);
  const blocked = [...r.problems, ...notOver(ctx, r)];
  if (ctx.bookings[r.weekStart]?.confirmedAt) blocked.push(`${r.week} is already booked — use book with --rebook to replace it`);
  const lines = r.earned
    ? proposeBooking({ earned: r.earned, bank: r.bankBefore, days: r.summary.bookingDays, loggedByDay: r.summary.loggedByDay, dayMin: r.summary.dayMin })
    : [];
  return {
    ...r,
    lines,
    bankAfter: r.earned ? bankAfterWeek(ctx, r.weekStart, r.bankBefore, r.earned, lines) : null,
    blocked,
    draft: { weekStart: r.weekStart, gapMode: r.gapMode, lines },
  };
}

// Days × (code, label) grid of booking lines.
export function formatLines(lines, weekStart, ctx) {
  const days = weekDays(weekStart).slice(0, 5);
  const rows = new Map();
  for (const l of lines) {
    const k = `${l.codeId}|${l.label || ""}`;
    if (!rows.has(k)) rows.set(k, { codeId: l.codeId, label: l.label || null, cells: {} });
    rows.get(k).cells[l.date] = (rows.get(k).cells[l.date] || 0) + l.minutes;
  }
  const out = [];
  out.push(`${pad("code", 36)}${days.map((d) => lpad(dayLabel(d).split(" ")[0], 7)).join("")}${lpad("total", 8)}`);
  for (const row of [...rows.values()].sort((a, b) => (ctx.label(a.codeId) + (a.label || "")).localeCompare(ctx.label(b.codeId) + (b.label || "")))) {
    const name = `${ctx.label(row.codeId)}${row.label ? ` as ${row.label}` : ""}`;
    out.push(`${pad(name.slice(0, 35), 36)}${days.map((d) => lpad(row.cells[d] ? hm(row.cells[d]) : "·", 7)).join("")}${lpad(hm(sumValues(row.cells)), 8)}`);
  }
  const perDay = bookedByDay(lines);
  out.push(`${pad("day total", 36)}${days.map((d) => lpad(hm(perDay[d] || 0), 7)).join("")}${lpad(hm(sumValues(perDay)), 8)}`);
  const notes = sortLines(lines).filter((l) => l.note);
  for (const l of notes) out.push(`  note ${dayLabel(l.date)} · ${ctx.label(l.codeId)}${l.label ? ` as ${l.label}` : ""}: ${l.note}`);
  return out.join("\n");
}

// The draft with one booking line per row, so it's easy to read and edit.
export function draftJSON(d) {
  const rows = d.lines.map((l) => `    ${JSON.stringify(l)}`).join(",\n");
  return `{\n  "weekStart": ${JSON.stringify(d.weekStart)},\n  "gapMode": ${JSON.stringify(d.gapMode)},\n  "lines": [${rows ? `\n${rows}\n  ` : ""}]\n}`;
}

export function formatSuggestion(r, ctx) {
  const out = [`Suggested booking — ${r.week}`, ""];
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
  const ids = new Set([...Object.keys(earned), ...Object.keys(booked), ...Object.keys(before), ...Object.keys(after)]);
  const out = [`${pad("code", 36)}${lpad("bank in", 9)}${lpad("earned", 8)}${lpad("booked", 8)}${lpad("bank out", 10)}`];
  for (const id of [...ids].sort((a, b) => ctx.label(a).localeCompare(ctx.label(b))))
    out.push(`${pad(ctx.label(id).slice(0, 35), 36)}${lpad(signed(before[id] || 0), 9)}${lpad(hm(earned[id] || 0), 8)}${lpad(hm(booked[id] || 0), 8)}${lpad(signed(after[id] || 0), 10)}`);
  out.push(`${pad("total", 36)}${lpad(signed(sumValues(before)), 9)}${lpad(hm(sumValues(earned)), 8)}${lpad(hm(sumValues(booked)), 8)}${lpad(signed(sumValues(after)), 10)}`);
  return out.join("\n");
}

export const bookingPath = (weekStart) => `hours/bookings/${weekStart.slice(0, 4)}/${weekStart}.json`;
export const dayPath = (date) => `hours/days/${date.slice(0, 4)}/${date}.json`;

// Checks a draft { weekStart, lines: [{date, codeId, minutes, label?, note?}],
// gapMode? } and builds the booking file. `rebook` allows replacing the
// week's booking (only the latest booked week, so no later bankAfter goes stale).
export function book(ctx, draft, { now = Date.now(), rebook = false } = {}) {
  const errors = [];
  if (!draft || typeof draft !== "object" || !Array.isArray(draft.lines)) return { errors: ["the draft needs weekStart and a lines list"] };
  const weekStart = weekStartOf(draft.weekStart || draft.lines[0]?.date || ctx.todayISO);
  if (draft.weekStart && draft.weekStart !== weekStart) errors.push(`weekStart ${draft.weekStart} isn't a Monday (that week starts ${weekStart})`);
  const r = weekReport(ctx, weekStart, draft.gapMode);
  errors.push(...r.problems, ...notOver(ctx, r));

  const existing = ctx.bookings[weekStart];
  if (isConfirmed(existing) && !rebook) errors.push(`${r.week} is already booked — run with --rebook to replace that booking`);
  if (rebook) {
    const later = Object.values(ctx.bookings).filter((b) => isConfirmed(b) && b.weekStart > weekStart);
    if (later.length) errors.push(`later weeks are booked too (${later.map((b) => b.weekStart).join(", ")}) — only the latest booked week can be re-booked`);
  }

  const lines = [];
  const seen = new Set();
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
    if (seen.has(lineKey(l))) errors.push(`${at}: a second line for ${dayLabel(l.date)} · ${ctx.label(l.codeId)}${l.label ? ` as ${l.label}` : ""} — merge them`);
    seen.add(lineKey(l));
    if (l.minutes > 0) lines.push(l);
  }
  // Weekly maximum per label (e.g. 320: at most 4h a week).
  const perLabel = {};
  for (const l of lines) if (l.label) perLabel[`${l.codeId}|${l.label}`] = (perLabel[`${l.codeId}|${l.label}`] || 0) + l.minutes;
  for (const [k, total] of Object.entries(perLabel)) {
    const [codeId, label] = k.split("|");
    const max = (ctx.codeById[codeId]?.labels || []).find((x) => x.label === label)?.maxWeekMin;
    if (max && total > max) errors.push(`${label} on ${ctx.label(codeId)}: ${hm(total)} booked, at most ${hm(max)} a week`);
  }
  errors.push(...checkDayTotals(lines, r.summary.bookingDays, { dayMin: r.summary.dayMin }).map((e) => e.replace(/^(\d{4}-\d{2}-\d{2})/, (d) => dayLabel(d))));

  if (!r.earned) return { errors, report: r };
  const booking = {
    weekStart,
    lines: sortLines(lines),
    gapMode: r.gapMode.kind === "single" ? { kind: "single", codeId: r.gapMode.codeId } : { kind: "proportional" },
    earned: r.earned,
    bankAfter: bankAfterWeek(ctx, weekStart, r.bankBefore, r.earned, lines),
    confirmedAt: now,
    by: "claude",
  };
  const shape = checkBookingShape(booking, weekStart, new Set(ctx.codes.map((c) => c.id)));
  if (shape) errors.push(shape);
  return { errors, booking, path: bookingPath(weekStart), content: serializeFile(booking), report: r, replaces: !!existing };
}

export function formatBook(res, ctx) {
  const r = res.report;
  const out = [];
  if (res.errors.length) {
    out.push(`NOT VALID — ${r ? r.week : "booking"}; nothing to write:`);
    for (const e of res.errors) out.push(`  ! ${e}`);
    if (!res.booking) return out.join("\n");
    out.push("");
  } else out.push(`OK — booking for ${r.week} is valid.`, "");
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

// ---------- bank, codes ----------

export function formatBankNow(ctx) {
  const { bank, basis } = bankBefore(ctx, "9999-12-31");
  const out = [`Bank per code after the last booked week (${basis}):`];
  for (const id of Object.keys(bank).sort((a, b) => ctx.label(a).localeCompare(ctx.label(b)))) out.push(`  ${pad(ctx.label(id), 40)}${lpad(signed(bank[id]), 9)}`);
  out.push(`  ${pad("total", 40)}${lpad(signed(sumValues(bank)), 9)}`);
  return out.join("\n");
}

export function formatCodes(ctx) {
  const out = ["Booking codes (id — label):"];
  for (const c of [...ctx.codes].sort((a, b) => ctx.label(a.id).localeCompare(ctx.label(b.id)))) {
    out.push(`  ${c.id} — ${ctx.label(c.id)}`);
    for (const l of c.labels || []) out.push(`      label "${l.label}"${l.name ? ` (${l.name})` : ""}${l.maxWeekMin ? `, at most ${hm(l.maxWeekMin)} a week` : ""}`);
  }
  return out.join("\n");
}

export { isoWeekNumber };
