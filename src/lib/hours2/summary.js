// Week summary — ties the per-day math together for one Mon–Sun week. See
// ARCHITECTURE.md §7 ("Hours 2.0"). Weekend days count toward paid/logged
// (so weekend work lands in the bank) but are never bookable.
import { weekDays, isWeekend } from "./week.js";
import { loggedByCode, paidMinutes, dayStatus, dayKind, isLeave, sumValues, dayGapCode, unassignedMinutes } from "./day.js";
import { earnedByCode } from "./earned.js";
import { addInto } from "./bank.js";
import { BOOKING_UNIT_MIN } from "./booking.js";

export const DEFAULT_SETTINGS = {
  id: "settings",
  bookableWeekMin: 2400,
  lunchMin: 30,
  gapMode: { kind: "proportional" },
  opening: null, // { weekStart, perCode: { codeId: minutes } }
};

export function dayMinutesFor(settings) {
  return Math.round(settings.bookableWeekMin / 5);
}

// worklog: { date: WorkDay }; todayISO/nowMin: for projecting today.
export function summarizeWeek(weekStart, worklog, settings, { todayISO, nowMin } = {}) {
  const lunchMin = settings.lunchMin;
  const dayMin = dayMinutesFor(settings);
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
  });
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
    dayMin,
  };
}

// `unit`: round earned per code to this many minutes (the booking grain);
// `carry`: rounding left over from earlier weeks (bank.js `carryBefore`).
export function earnedForWeek(summary, gapMode, unit = BOOKING_UNIT_MIN, carry = 0) {
  return earnedByCode(summary.loggedByCode, summary.paid, gapMode, summary.pinnedGap, { unit, carry });
}
