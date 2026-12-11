import { describe, it, expect } from "vitest";
import { mergeFile } from "./merge.js";
import { serializeFile, sameRecord } from "./files.js";
import { validateDay } from "./hours/validate.js";
import { hoursDomain } from "./hours/index.js";
import { ledgerDomain } from "./ledger/index.js";
import { tasksDomain } from "./tasks/index.js";

const day = (date, extra = {}) => ({ date, segments: [], ...extra });

describe("mergeFile", () => {
  it("pushes local-only changes and pulls remote-only changes", () => {
    const base = { a: { v: 1 }, b: { v: 1 } };
    const r = mergeFile({ base, local: { a: { v: 2 }, b: { v: 1 } }, remote: { a: { v: 1 }, b: { v: 3 } } });
    expect(r.nextRemote).toEqual({ a: { v: 2 }, b: { v: 3 } });
    expect(r.toLocal).toEqual([{ key: "b", value: { v: 3 } }]);
    expect(r.nextBase).toEqual({ a: { v: 2 }, b: { v: 3 } });
    expect(r.conflicts).toEqual([]);
  });

  it("lets the repo win when both changed, reporting the local version", () => {
    const r = mergeFile({ base: { a: { v: 1 } }, local: { a: { v: 2 } }, remote: { a: { v: 3 } } });
    expect(r.nextRemote).toEqual({ a: { v: 3 } });
    expect(r.toLocal).toEqual([{ key: "a", value: { v: 3 } }]);
    expect(r.conflicts).toEqual([{ key: "a", local: { v: 2 }, remote: { v: 3 } }]);
  });

  it("treats the same change on both sides as no conflict, whatever the key order", () => {
    const r = mergeFile({ base: {}, local: { a: { x: 1, y: 2 } }, remote: { a: { y: 2, x: 1 } } });
    expect(r.toLocal).toEqual([]);
    expect(r.conflicts).toEqual([]);
  });

  it("propagates deletes both ways", () => {
    const base = { a: { v: 1 }, b: { v: 1 } };
    const r = mergeFile({ base, local: { b: { v: 1 } }, remote: { a: { v: 1 } } });
    expect(r.nextRemote).toEqual({});
    expect(r.toLocal).toEqual([{ key: "b", value: undefined }]);
    expect(r.nextBase).toEqual({});
  });

  it("first sync (no base): uploads local-only, downloads remote-only, repo wins on both", () => {
    const r = mergeFile({ local: { a: { v: 1 }, c: { v: 1 } }, remote: { b: { v: 2 }, c: { v: 9 } } });
    expect(r.nextRemote).toEqual({ a: { v: 1 }, b: { v: 2 }, c: { v: 9 } });
    expect(r.conflicts.map((c) => c.key)).toEqual(["c"]);
  });

  it("never pulls an invalid remote record, and doesn't push over it", () => {
    const validate = (rec) => (rec.bad ? "bad" : null);
    const r = mergeFile({ base: { a: { v: 1 } }, local: { a: { v: 2 } }, remote: { a: { bad: true } }, validate });
    expect(r.invalid).toEqual([{ key: "a", error: "bad" }]);
    expect(r.toLocal).toEqual([]);
    expect(r.nextRemote).toEqual({ a: { bad: true } });
    expect(r.nextBase).toEqual({ a: { v: 1 } });
  });
});

describe("layout", () => {
  it("puts each day and booked week in a file of its own, other stores in one file each", () => {
    const { recordsToFiles, storeForPath, decode, encode } = hoursDomain;
    const files = recordsToFiles({
      worklog: [day("2026-11-30"), day("2026-12-01")],
      bookings: [{ weekStart: "2026-11-30" }],
      bookingcodes: [{ id: "c1" }],
      hoursSettings: [{ id: "settings" }],
    });
    expect(Object.keys(files).sort()).toEqual([
      "hours/bookings/2026/2026-11-30.json",
      "hours/codes.json",
      "hours/days/2026/2026-11-30.json",
      "hours/days/2026/2026-12-01.json",
      "hours/settings.json",
    ]);
    expect(storeForPath("hours/days/2026/2026-12-01.json")).toBe("worklog");
    expect(storeForPath("hours/bookings/2026/2026-11-30.json")).toBe("bookings");
    expect(storeForPath("hours/worklog/2026-12.json")).toBe(null);
    expect(storeForPath("hours/tools/hours.mjs")).toBe(null);
    expect(storeForPath("tasks/tasks.json")).toBe(null);
    // A day file is the day itself; the engine sees it keyed by its name.
    expect(decode("hours/days/2026/2026-12-01.json", day("2026-12-01"))).toEqual({ "2026-12-01": day("2026-12-01") });
    expect(encode("hours/days/2026/2026-12-01.json", { "2026-12-01": day("2026-12-01") })).toEqual(day("2026-12-01"));
  });

  it("splits ledger balances and actuals per year", () => {
    const { recordsToFiles, storeForPath } = ledgerDomain;
    const files = recordsToFiles({
      finBalances: [{ key: "2025-12|a", month: "2025-12" }, { key: "2026-01|a", month: "2026-01" }],
      finActuals: [{ key: "2026-01|l", month: "2026-01" }],
      finAccounts: [{ id: "a" }],
    });
    expect(Object.keys(files).sort()).toEqual(["ledger/accounts.json", "ledger/actuals/2026.json", "ledger/balances/2025.json", "ledger/balances/2026.json"]);
    expect(storeForPath("ledger/balances/2026.json")).toBe("finBalances");
    expect(storeForPath("ledger/summary.json")).toBe(null);
    expect(tasksDomain.storeForPath("tasks/templates.json")).toBe("templates");
  });

  it("serializes deterministically", () => {
    expect(serializeFile({ b: { y: 1, x: 2 }, a: 1 })).toBe(serializeFile({ a: 1, b: { x: 2, y: 1 } }));
    expect(sameRecord(undefined, null)).toBe(true);
  });
});

describe("validateDay", () => {
  const codes = new Set(["c1"]);
  const ok = day("2026-12-10", {
    officeIn: "08:00",
    segments: [
      { start: "08:20", end: "10:00", codeId: "c1" },
      { start: "10:00", end: "10:15", codeId: null },
      { start: "10:15", end: null, codeId: null, unassigned: true },
    ],
  });
  it("accepts a well-formed day", () => expect(validateDay(ok, "2026-12-10", codes)).toBe(null));
  it.each([
    ["a key mismatch", ok, "2026-12-11"],
    ["an unknown code", day("2026-12-10", { segments: [{ start: "08:00", end: "09:00", codeId: "zz" }] }), "2026-12-10"],
    ["overlap", day("2026-12-10", { segments: [{ start: "08:00", end: "09:00", codeId: null }, { start: "08:30", end: "09:30", codeId: null }] }), "2026-12-10"],
    ["end before start", day("2026-12-10", { segments: [{ start: "09:00", end: "08:00", codeId: null }] }), "2026-12-10"],
    ["an open segment that isn't last", day("2026-12-10", { segments: [{ start: "08:00", end: null, codeId: null }, { start: "09:00", end: "10:00", codeId: null }] }), "2026-12-10"],
    ["a bad time", day("2026-12-10", { officeIn: "8:00" }), "2026-12-10"],
    ["unassigned with a code", day("2026-12-10", { segments: [{ start: "08:00", end: "09:00", codeId: "c1", unassigned: true }] }), "2026-12-10"],
  ])("refuses %s", (_, d, key) => expect(validateDay(d, key, codes)).toBeTruthy());
});
