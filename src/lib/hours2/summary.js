// Week summary — ties the per-day math together for one Mon–Sun week. See
// ARCHITECTURE.md §7 ("Hours 2.0"). Weekend days count toward paid/logged
// (so weekend work lands in the bank) but are never bookable.
// Leave days: without a leave code (`settings.leaveCodeId`) they lower the
// week's bookable hours and pay 0. With one, they're booked like any workday
// — 8h on the leave code, which also earns those 8h — so either way leave is
// bank-neutral.
import { weekDays, isWeekend } from "./week.js";
import { loggedByCode, paidMinutes, dayStatus, dayKind, isLeave, sumValues, dayGapCode, unassignedMinutes } from "./day.js";
import { earnedByCode } from "./earned.js";
import { addInto } from "./bank.js";
import { proposeBooking } from "./booking.js";

export const DEFAULT_SETTINGS = {
  id: "settings",
  bookableWeekMin: 2400,
  lunchMin: 30,
  gapMode: { kind: "proportional" },
  opening: null, // { weekStart, perCode: { codeId: minutes } }
  leaveCodeId: null, // code leave days are booked on; null = leave isn't booked
};

export function dayMinutesFor(settings) {
  return Math.round(settings.bookableWeekMin / 5);
}

// worklog: { date: WorkDay }; todayISO/nowMin: for projecting today.
export function summarizeWeek(weekStart, worklog, settings, { todayISO, nowMin } = {}) {
  const lunchMin = settings.lunchMin;
  const dayMin = dayMinutesFor(settings);
  const leaveCodeId = settings.leaveCodeId || null;
  const days = weekDays(weekStart).map((date) => {
    const day = worklog[date] || null;
    const isToday = date === todayISO;
    const opts = { lunchMin, nowMin: isToday ? nowMin : undefined };
    const logged = loggedByCode(day, opts.nowMin);
    return {
      date,
      day,
      isToday,
      weekend: isWeekend(date),
      isFuture: !!todayISO && date > todayISO,
      status: dayStatus(day, { isToday, isPast: !!todayISO && date < todayISO }),
      kind: dayKind(day, opts),
      paid: paidMinutes(day, opts),
      loggedByCode: logged,
      logged: sumValues(logged),
      unassigned: unassignedMinutes(day, opts.nowMin),
      leave: !isWeekend(date) && isLeave(day),
      gapCodeId: dayGapCode(day),
    };
  }).map((d) => (d.leave && leaveCodeId ? { ...d, paid: dayMin, leaveMin: dayMin } : { ...d, leaveMin: 0 }));
  // Gap of days that send their unlogged time to their own code.
  const pinnedGap = {};
  for (const d of days) {
    if (!d.gapCodeId || d.leave) continue;
    const g = d.paid - d.logged;
    if (g) pinnedGap[d.gapCodeId] = (pinnedGap[d.gapCodeId] || 0) + g;
  }
  const loggedTotalByCode = {};
  for (const d of days) addInto(loggedTotalByCode, d.loggedByCode);
  const leaveDays = days.filter((d) => d.leave).length;
  const bookable = settings.bookableWeekMin - (leaveCodeId ? 0 : leaveDays * dayMin);
  const paid = days.reduce((s, d) => s + d.paid, 0);
  const logged = sumValues(loggedTotalByCode);
  // Booked leave: earned straight on the leave code, outside the gap modes.
  const leave = days.reduce((s, d) => s + d.leaveMin, 0);
  const leaveByCode = leave ? { [leaveCodeId]: leave } : {};
  return {
    weekStart,
    days,
    bookable,
    paid,
    logged,
    leave,
    leaveByCode,
    diff: paid - bookable,
    loggedByCode: loggedTotalByCode,
    pinnedGap,
    // Per-day hints for where the proposal books each code; a booked leave day
    // asks for its leave code.
    loggedByDay: Object.fromEntries(days.map((d) => [d.date, d.leaveMin ? { [leaveCodeId]: d.leaveMin } : d.loggedByCode])),
    bookingDays: days.filter((d) => !d.weekend).map((d) => ({ date: d.date, bookable: !d.leave || !!leaveCodeId })),
    // Days with work that has no code yet — assign before booking.
    unassigned: days.filter((d) => d.unassigned > 0).map((d) => ({ date: d.date, minutes: d.unassigned })),
    incomplete: days.filter((d) => d.status === "incomplete").map((d) => d.date),
    open: days.filter((d) => d.status === "open").map((d) => d.date),
    dayMin,
  };
}

// Booked leave is earned on the leave code as is; only the rest of paid goes
// through the gap mode, so leave never takes a share of the gap.
export function earnedForWeek(summary, gapMode) {
  const res = earnedByCode(summary.loggedByCode, summary.paid - (summary.leave || 0), gapMode, summary.pinnedGap);
  if (res.error) return res;
  return { ...res, earned: addInto(res.earned, summary.leaveByCode || {}) };
}

// The booking proposal for a week: booked leave days get exactly their day on
// the leave code, and the rest of earned (+ bank) is proposed over the other
// workdays as usual.
export function proposeWeekBooking(summary, earned, bank = {}) {
  const leaveDates = new Set(summary.days.filter((d) => d.leaveMin).map((d) => d.date));
  const rest = addInto({ ...earned }, summary.leaveByCode || {}, -1);
  for (const k of Object.keys(rest)) if (!rest[k]) delete rest[k];
  // The leave code is only booked on leave days.
  const leaveCodeId = Object.keys(summary.leaveByCode || {})[0];
  const restBank = { ...bank };
  if (leaveCodeId) delete restBank[leaveCodeId];
  const days = summary.bookingDays.map((d) => (leaveDates.has(d.date) ? { ...d, bookable: false } : d));
  const lines = proposeBooking({ earned: rest, bank: restBank, days, loggedByDay: summary.loggedByDay, dayMin: summary.dayMin });
  for (const date of leaveDates) lines.push({ date, codeId: leaveCodeId, minutes: summary.dayMin });
  const order = summary.bookingDays.map((d) => d.date);
  return lines.sort((a, b) => order.indexOf(a.date) - order.indexOf(b.date));
}
