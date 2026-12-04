import { describe, it, expect } from "vitest";
import { summarizeWeek, earnedForWeek, proposeWeekBooking, DEFAULT_SETTINGS } from "./summary.js";
import { validateBooking, bookedByCode } from "./booking.js";
import { weekLabel, weekStartOf, isoWeekNumber } from "./week.js";

const seg = (start, end, codeId = "a") => ({ start, end, codeId });

describe("summarizeWeek", () => {
  const worklog = {
    "2026-09-21": { date: "2026-09-21", officeIn: "08:00", officeOut: "16:30", segments: [seg("08:15", "16:15")] }, // paid 480, logged 480
    "2026-09-22": { date: "2026-09-22", segments: [seg("08:00", "12:00"), seg("12:30", "16:30", "b")] }, // 480
    "2026-09-23": { date: "2026-09-23", officeIn: "08:00", officeOut: "17:30", segments: [seg("09:00", "17:00")] }, // paid 540, logged 480
    "2026-09-24": { date: "2026-09-24", segments: [seg("08:00", null)] }, // incomplete
    "2026-09-25": { date: "2026-09-25", dayOff: "leave", segments: [] },
  };
  const s = summarizeWeek("2026-09-21", worklog, DEFAULT_SETTINGS, { todayISO: "2026-09-28" });

  it("totals the week", () => {
    expect(s.bookable).toBe(1920);
    expect(s.paid).toBe(480 + 480 + 540);
    expect(s.logged).toBe(480 + 480 + 480);
    expect(s.loggedByCode).toEqual({ a: 480 + 240 + 480, b: 240 });
    expect(s.diff).toBe(1500 - 1920);
    expect(s.incomplete).toEqual(["2026-09-24"]);
    expect(s.bookingDays.map((d) => d.bookable)).toEqual([true, true, true, true, false]);
  });

  it("counts weekend work toward paid but never books it", () => {
    const w = summarizeWeek(
      "2026-09-21",
      { ...worklog, "2026-09-26": { date: "2026-09-26", segments: [seg("10:00", "12:00", "b")] } },
      DEFAULT_SETTINGS,
      { todayISO: "2026-09-28" },
    );
    expect(w.days).toHaveLength(7);
    expect(w.days[5]).toMatchObject({ weekend: true, paid: 120, leave: false });
    expect(w.paid).toBe(s.paid + 120);
    expect(w.loggedByCode.b).toBe(240 + 120);
    expect(w.bookable).toBe(s.bookable);
    expect(w.bookingDays.map((d) => d.date)).toEqual(s.bookingDays.map((d) => d.date));
  });

  it("a day's own gap code takes that day's gap; the rest follows the week mode", () => {
    const wl = { ...worklog, "2026-09-23": { ...worklog["2026-09-23"], gapCodeId: "c" } };
    const w = summarizeWeek("2026-09-21", wl, DEFAULT_SETTINGS, { todayISO: "2026-09-28" });
    expect(w.pinnedGap).toEqual({ c: 60 });
    const { earned } = earnedForWeek(w, { kind: "single", codeId: "b" });
    expect(earned).toEqual({ a: 1200, b: 240, c: 60 });
  });

  it("lists days with work that has no code yet", () => {
    const wl = { ...worklog, "2026-09-22": { date: "2026-09-22", segments: [seg("08:00", "12:00"), { start: "12:30", end: "16:30", codeId: null, unassigned: true }] } };
    const w = summarizeWeek("2026-09-21", wl, DEFAULT_SETTINGS, { todayISO: "2026-09-28" });
    expect(w.unassigned).toEqual([{ date: "2026-09-22", minutes: 240 }]);
    expect(w.paid).toBe(s.paid);
    expect(w.logged).toBe(s.logged - 240);
    expect(s.unassigned).toEqual([]);
  });

  it("earned sums to paid", () => {
    const { earned } = earnedForWeek(s, { kind: "proportional" });
    expect(Object.values(earned).reduce((a, b) => a + b, 0)).toBe(s.paid);
  });
});

describe("booked leave (leave code set)", () => {
  const full = (date, codeId = "a") => ({ date, segments: [seg("08:00", "12:00", codeId), seg("12:30", "16:30", codeId)] }); // 480
  const worklog = {
    "2026-09-21": full("2026-09-21"),
    "2026-09-22": full("2026-09-22", "b"),
    "2026-09-23": { date: "2026-09-23", officeIn: "08:00", officeOut: "17:30", segments: [seg("09:00", "17:00")] }, // paid 540, logged 480
    "2026-09-24": full("2026-09-24"),
    "2026-09-25": { date: "2026-09-25", dayOff: "leave", segments: [] },
  };
  const settings = { ...DEFAULT_SETTINGS, leaveCodeId: "leave" };
  const w = summarizeWeek("2026-09-21", worklog, settings, { todayISO: "2026-09-28" });
  const without = summarizeWeek("2026-09-21", worklog, DEFAULT_SETTINGS, { todayISO: "2026-09-28" });

  it("keeps the full week bookable and pays the leave day", () => {
    expect(w.bookable).toBe(2400);
    expect(w.paid).toBe(without.paid + 480);
    expect(w.diff).toBe(without.diff); // bank-neutral either way
    expect(w.logged).toBe(without.logged);
    expect(w.bookingDays.map((d) => d.bookable)).toEqual([true, true, true, true, true]);
  });

  it("earns the leave on the leave code, outside the gap", () => {
    const { earned, gap } = earnedForWeek(w, { kind: "proportional" });
    expect(gap).toBe(60);
    expect(earned.leave).toBe(480);
    expect(Object.values(earned).reduce((a, b) => a + b, 0)).toBe(w.paid);
    const { earned: before } = earnedForWeek(without, { kind: "proportional" });
    expect({ ...earned, leave: undefined }).toEqual({ ...before, leave: undefined });
  });

  it("proposes the leave day as a full day on the leave code", () => {
    const { earned } = earnedForWeek(w, { kind: "single", codeId: "a" });
    const lines = proposeWeekBooking(w, earned, { leave: 90, b: 60 });
    expect(validateBooking(lines, w.bookingDays, { dayMin: w.dayMin })).toEqual([]);
    expect(lines.filter((l) => l.date === "2026-09-25")).toEqual([{ date: "2026-09-25", codeId: "leave", minutes: 480 }]);
    expect(bookedByCode(lines).leave).toBe(480);
  });

  it("without a leave code, leave stays out of the booking", () => {
    const { earned } = earnedForWeek(without, { kind: "proportional" });
    const lines = proposeWeekBooking(without, earned);
    expect(validateBooking(lines, without.bookingDays, { dayMin: without.dayMin })).toEqual([]);
    expect(lines.some((l) => l.date === "2026-09-25")).toBe(false);
  });
});

describe("week labels", () => {
  it("uses ISO week numbers and Monday starts", () => {
    expect(weekStartOf("2026-09-26")).toBe("2026-09-21");
    expect(isoWeekNumber("2026-09-21")).toBe(39);
    expect(isoWeekNumber("2026-01-01")).toBe(1);
    expect(isoWeekNumber("2027-01-01")).toBe(53);
    expect(weekLabel("2026-09-28")).toBe("wk 40 · 28 sep – 2 oct");
  });
});
