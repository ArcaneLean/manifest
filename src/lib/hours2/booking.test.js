import { describe, it, expect } from "vitest";
import { proposeBooking, validateBooking, bookedByCode, setCell, roundToStep } from "./booking.js";

const week = ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25"];
const days = week.map((date) => ({ date, bookable: true }));

describe("proposeBooking", () => {
  it("books exactly 40h in whole minutes, 8h per day", () => {
    const lines = proposeBooking({ earned: { a: 1500, b: 700, c: 245 }, days });
    expect(validateBooking(lines, days)).toEqual([]);
    const byCode = bookedByCode(lines);
    expect(Object.values(byCode).reduce((s, v) => s + v, 0)).toBe(2400);
    for (const m of Object.values(byCode)) expect(Number.isInteger(m)).toBe(true);
  });

  it("books in quarter hours, every cell a multiple of 15m", () => {
    const lines = proposeBooking({ earned: { a: 1453, b: 947 }, days });
    expect(bookedByCode(lines)).toEqual({ a: 1455, b: 945 });
    for (const l of lines) expect(l.minutes % 15).toBe(0);
    expect(validateBooking(lines, days)).toEqual([]);
  });

  it("leaves rounded-off minutes in the bank and books them once they add up", () => {
    // week 1: 1453 / 947 earned → booked 1455 / 945, bank a −2, b +2
    const w1 = bookedByCode(proposeBooking({ earned: { a: 1453, b: 947 }, days }));
    expect(w1).toEqual({ a: 1455, b: 945 });
    // later: b has 8m banked → that's worth a quarter hour this week
    const w2 = bookedByCode(proposeBooking({ earned: { a: 2392 }, bank: { b: 8 }, days }));
    expect(w2).toEqual({ a: 2385, b: 15 });
  });

  it("rounds logged-day preferences to quarter hours too", () => {
    const loggedByDay = { "2026-09-21": { a: 247, b: 233 } };
    const lines = proposeBooking({ earned: { a: 1200, b: 1200 }, days, loggedByDay });
    for (const l of lines) expect(l.minutes % 15).toBe(0);
    expect(lines.filter((l) => l.date === "2026-09-21")).toEqual([
      { date: "2026-09-21", codeId: "a", minutes: 240 },
      { date: "2026-09-21", codeId: "b", minutes: 240 },
    ]);
    expect(validateBooking(lines, days)).toEqual([]);
  });

  it("falls back to whole minutes when a workday isn't whole quarter hours", () => {
    const lines = proposeBooking({ earned: { a: 1453, b: 947 }, days, dayMin: 487 });
    expect(validateBooking(lines, days, { dayMin: 487 })).toEqual([]);
  });

  it("can still book to the minute with unit 1", () => {
    const lines = proposeBooking({ earned: { a: 1453, b: 947 }, days, unit: 1 });
    expect(bookedByCode(lines)).toEqual({ a: 1453, b: 947 });
  });

  it("adds the bank to the target so owed hours get booked", () => {
    // earned 38h on a, owed +2h on b -> book 38h a + 2h b
    const lines = proposeBooking({ earned: { a: 2280 }, bank: { b: 120 }, days });
    expect(bookedByCode(lines)).toEqual({ a: 2280, b: 120 });
  });

  it("negative bank lowers a code's target but never below zero", () => {
    const lines = proposeBooking({ earned: { a: 1200, b: 1200 }, bank: { b: -1500 }, days });
    expect(bookedByCode(lines)).toEqual({ a: 2400 });
  });

  it("prefers booking a code on the days it was logged", () => {
    const loggedByDay = { "2026-09-21": { b: 480 }, "2026-09-22": { a: 480 }, "2026-09-23": { a: 480 }, "2026-09-24": { a: 480 }, "2026-09-25": { a: 480 } };
    const lines = proposeBooking({ earned: { a: 1920, b: 480 }, days, loggedByDay });
    expect(lines.filter((l) => l.codeId === "b")).toEqual([{ date: "2026-09-21", codeId: "b", minutes: 480 }]);
  });

  it("skips leave days (bookable total drops by 8h)", () => {
    const withLeave = days.map((d, i) => ({ ...d, bookable: i !== 4 }));
    const lines = proposeBooking({ earned: { a: 1920 }, days: withLeave });
    expect(validateBooking(lines, withLeave)).toEqual([]);
    expect(lines.some((l) => l.date === "2026-09-25")).toBe(false);
  });

  it("returns nothing when there's nothing to book", () => {
    expect(proposeBooking({ earned: {}, days })).toEqual([]);
  });
});

describe("validateBooking", () => {
  it("reports short days and non-whole minutes, but accepts any minute", () => {
    let lines = proposeBooking({ earned: { a: 2400 }, days });
    lines = setCell(lines, "2026-09-21", "a", 450);
    expect(validateBooking(lines, days).length).toBe(1);
    lines = setCell(lines, "2026-09-21", "a", 467);
    lines = setCell(lines, "2026-09-21", "b", 13);
    expect(validateBooking(lines, days)).toEqual([]);
    lines = setCell(lines, "2026-09-21", "b", 12.5);
    expect(validateBooking(lines, days).length).toBe(2);
  });
});

describe("roundToStep", () => {
  it("snaps to the nearest quarter hour", () => {
    expect(roundToStep(463)).toBe(465);
    expect(roundToStep(457)).toBe(450);
    expect(roundToStep(0)).toBe(0);
  });
});
