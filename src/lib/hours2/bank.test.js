import { describe, it, expect } from "vitest";
import { bankByCode, carryBefore, isStale, weekDelta } from "./bank.js";
import { earnedByCode } from "./earned.js";

const booking = (weekStart, earned, lines, confirmedAt = 1) => ({ weekStart, earned, lines, confirmedAt, gapMode: { kind: "proportional" } });

describe("bankByCode", () => {
  const opening = { weekStart: "2026-09-14", perCode: { a: 90, b: -30 } };
  const bookings = [
    booking("2026-09-07", { a: 999 }, []), // before opening: ignored
    booking("2026-09-14", { a: 1500, b: 960 }, [{ date: "2026-09-14", codeId: "a", minutes: 1440 }, { date: "2026-09-15", codeId: "b", minutes: 960 }]),
    booking("2026-09-21", { a: 2400 }, [{ date: "2026-09-21", codeId: "a", minutes: 2400 }], null), // draft: ignored
  ];
  it("adds confirmed weeks' earned − booked onto the opening balance", () => {
    expect(bankByCode(opening, bookings)).toEqual({ a: 150, b: -30 });
  });
  it("can stop before a given week", () => {
    expect(bankByCode(opening, bookings, { beforeWeekStart: "2026-09-14" })).toEqual({ a: 90, b: -30 });
  });
  it("counts every confirmed week when there's no opening balance", () => {
    expect(bankByCode(null, bookings).a).toBe(999 + 60);
  });
  it("weekDelta is earned − booked", () => {
    expect(weekDelta(bookings[1])).toEqual({ a: 60, b: 0 });
  });
});

describe("isStale", () => {
  it("flags a confirmed week whose earned changed", () => {
    const b = booking("2026-09-14", { a: 100 }, []);
    expect(isStale(b, { a: 100 })).toBe(false);
    expect(isStale(b, { a: 100, b: 0 })).toBe(false);
    expect(isStale(b, { a: 130 })).toBe(true);
    expect(isStale({ ...b, confirmedAt: null }, { a: 130 })).toBe(false);
  });
});

describe("rounding carry", () => {
  it("sums paid − Σ earned over confirmed weeks that store paid", () => {
    const bs = [
      { ...booking("2026-09-07", { a: 480 }, []), paid: 487 },
      { ...booking("2026-09-14", { a: 300, b: 180 }, []), paid: 476 },
      booking("2026-09-21", { a: 473 }, []), // older booking, no paid: carries nothing
      { ...booking("2026-09-28", { a: 480 }, []), paid: 490, confirmedAt: null },
    ];
    expect(carryBefore(null, bs)).toBe(7 - 4);
    expect(carryBefore(null, bs, { beforeWeekStart: "2026-09-14" })).toBe(7);
    expect(carryBefore({ weekStart: "2026-09-14", perCode: {} }, bs)).toBe(-4);
  });

  it("over many weeks keeps every code in quarter hours and loses no minutes", () => {
    const bookings = [];
    let paidTotal = 0;
    const weeks = [
      [{ a: 1203, b: 611, c: 97 }, 2417],
      [{ a: 1488, c: 913 }, 2398],
      [{ b: 2391 }, 2403],
      [{ a: 800, b: 800, c: 806 }, 2409],
      [{ a: 1, b: 2, c: 2380 }, 2388],
    ];
    weeks.forEach(([logged, paid], i) => {
      const weekStart = `2026-10-${String(5 + 7 * i).padStart(2, "0")}`;
      const carry = carryBefore(null, bookings);
      expect(Math.abs(carry)).toBeLessThan(8);
      const { earned } = earnedByCode(logged, paid, { kind: "proportional" }, {}, { unit: 15, carry });
      bookings.push({ ...booking(weekStart, earned, [{ date: weekStart, codeId: "a", minutes: 2400 }]), paid });
      paidTotal += paid;
    });
    const bank = bankByCode(null, bookings);
    for (const v of Object.values(bank)) expect(Math.abs(v % 15)).toBe(0);
    const total = Object.values(bank).reduce((s, v) => s + v, 0);
    expect(total + carryBefore(null, bookings)).toBe(paidTotal - 2400 * weeks.length);
  });
});
