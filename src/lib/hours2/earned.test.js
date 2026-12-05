import { describe, it, expect } from "vitest";
import { apportion, earnedByCode, roundToUnit } from "./earned.js";

const sum = (m) => Object.values(m).reduce((s, v) => s + v, 0);

describe("apportion", () => {
  it("sums exactly with uneven splits", () => {
    const r = apportion({ a: 1, b: 1, c: 1 }, 100);
    expect(sum(r)).toBe(100);
    expect(Object.values(r).sort()).toEqual([33, 33, 34]);
  });
  it("handles negative totals", () => {
    const r = apportion({ a: 2, b: 1 }, -31);
    expect(sum(r)).toBe(-31);
  });
  it("returns null when there's nothing to spread over", () => {
    expect(apportion({ a: 0 }, 10)).toBeNull();
    expect(apportion({}, 0)).toEqual({});
  });
});

describe("earnedByCode", () => {
  const logged = { a: 1200, b: 600 };
  it("proportional: spreads the gap by logged share, Σ earned = paid", () => {
    const { earned, gap } = earnedByCode(logged, 1900, { kind: "proportional" });
    expect(gap).toBe(100);
    expect(sum(earned)).toBe(1900);
    expect(earned.a).toBe(1267);
    expect(earned.b).toBe(633);
  });
  it("single: puts the whole gap on the chosen code, even an unlogged one", () => {
    const { earned } = earnedByCode(logged, 1900, { kind: "single", codeId: "c" });
    expect(earned).toEqual({ a: 1200, b: 600, c: 100 });
  });
  it("negative gap works in both modes", () => {
    expect(sum(earnedByCode(logged, 1770, { kind: "proportional" }).earned)).toBe(1770);
    expect(earnedByCode(logged, 1770, { kind: "single", codeId: "a" }).earned).toEqual({ a: 1170, b: 600 });
  });
  it("proportional with nothing logged is an error", () => {
    expect(earnedByCode({}, 480, { kind: "proportional" }).error).toBeTruthy();
    expect(earnedByCode({}, 480, { kind: "single", codeId: "a" }).earned).toEqual({ a: 480 });
  });
  it("pinned per-day gap goes to its code; only the rest follows the mode", () => {
    // gap 100: 60 pinned to c by a day, the remaining 40 by mode
    expect(earnedByCode(logged, 1900, { kind: "single", codeId: "a" }, { c: 60 }).earned).toEqual({ a: 1240, b: 600, c: 60 });
    const prop = earnedByCode(logged, 1900, { kind: "proportional" }, { c: 60 }).earned;
    expect(prop).toEqual({ a: 1227, b: 613, c: 60 });
    expect(sum(prop)).toBe(1900);
  });
  it("fully pinned gap needs no mode, even with nothing logged", () => {
    expect(earnedByCode({}, 480, { kind: "proportional" }, { a: 480 }).earned).toEqual({ a: 480 });
  });
});

describe("roundToUnit", () => {
  it("rounds each part to the unit, summing to the total rounded to the unit", () => {
    const r = roundToUnit({ a: 1267, b: 633 }, 15);
    expect(r).toEqual({ a: 1275, b: 630 });
    expect(sum(r)).toBe(1905);
  });
  it("rounds the total half up and handles negatives", () => {
    expect(sum(roundToUnit({ a: 7, b: 0 }, 15))).toBe(0);
    expect(sum(roundToUnit({ a: 8, b: 0 }, 15))).toBe(15);
    expect(roundToUnit({ a: -20, b: 500 }, 15)).toEqual({ a: -15, b: 495 });
  });
  it("is a no-op for unit 1", () => {
    expect(roundToUnit({ a: 7 }, 1)).toEqual({ a: 7 });
  });
});

describe("earnedByCode with a unit", () => {
  it("rounds earned per code to quarter hours", () => {
    const { earned, gap } = earnedByCode({ a: 1200, b: 600 }, 1900, { kind: "proportional" }, {}, { unit: 15 });
    expect(gap).toBe(100);
    expect(earned).toEqual({ a: 1275, b: 630 });
    for (const v of Object.values(earned)) expect(v % 15).toBe(0);
  });
});

describe("roundToUnit with a carry", () => {
  it("adds the carry before rounding the total", () => {
    // 1900 alone rounds to 1905; with −8 carried it's 1892 → 1890
    expect(sum(roundToUnit({ a: 1267, b: 633 }, 15, -8))).toBe(1890);
    // 1906 alone rounds to 1905; with +2 carried it's 1908 → 1905
    expect(sum(roundToUnit({ a: 1270, b: 636 }, 15, 2))).toBe(1905);
    expect(sum(roundToUnit({ a: 1270, b: 636 }, 15, 7))).toBe(1920);
  });
});
