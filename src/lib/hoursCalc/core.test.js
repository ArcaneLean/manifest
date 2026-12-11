import { describe, it, expect } from "vitest";
import { makeContext, weekReport, suggestBooking, book, bankBefore, dayReport, draftJSON, hm } from "./core.js";
import { parseFile } from "../sync/files.js";

const codes = [
  { id: "alg", projectId: "p1", name: "Algemeen", code: "240", labels: [{ label: "320", name: "Vrijgestelde uren", maxWeekMin: 240 }] },
  { id: "dev", projectId: "p2", name: "Development" },
  { id: "old", projectId: "p2", name: "Old", archived: true },
];
const projects = [{ id: "p1", name: "Blenddata" }, { id: "p2", name: "Klant" }];
const settings = { id: "settings", bookableWeekMin: 2400, lunchMin: 30, gapMode: { kind: "proportional" }, opening: { weekStart: "2026-11-30", perCode: { alg: 60 } } };
const WEEK = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"];
// Office 08:30–17:15 (paid 8h15), logged 3h dev + 2h alg + 1h30 dev.
const officeDay = (date) => ({
  date,
  officeIn: "08:30",
  officeOut: "17:15",
  segments: [
    { start: "09:00", end: "12:00", codeId: "dev" },
    { start: "13:00", end: "15:00", codeId: "alg" },
    { start: "15:00", end: "16:30", codeId: "dev" },
  ],
});
const ctxWith = ({ days = WEEK.map(officeDay), bookings = [], todayISO = "2026-12-11", nowMin = 18 * 60 } = {}) =>
  makeContext({ codes, projects, settings, days, bookings }, { todayISO, nowMin });

const draftFrom = (ctx) => JSON.parse(draftJSON(suggestBooking(ctx, "2026-12-07").draft));

describe("hours calculator", () => {
  it("reports the week with the app's own math", () => {
    const r = weekReport(ctxWith(), "2026-12-09");
    expect(r.weekStart).toBe("2026-12-07");
    expect(r.paid).toBe(5 * 495);
    expect(r.logged).toBe(5 * 390);
    expect(r.loggedByCode).toEqual({ alg: 600, dev: 1350 });
    expect(r.earned.alg + r.earned.dev).toBe(5 * 495);
    expect(r.bankBefore).toEqual({ alg: 60 });
    expect(r.problems).toEqual([]);
    expect(r.status).toBe("not booked");
  });

  it("names what blocks a booking", () => {
    const days = WEEK.map(officeDay);
    days[1] = { ...days[1], officeOut: null };
    days[2] = { ...days[2], segments: [...days[2].segments, { start: "16:30", end: "17:00", codeId: null, unassigned: true }] };
    const s = suggestBooking(ctxWith({ days }), "2026-12-07");
    expect(s.blocked.join("\n")).toMatch(/tue 8: in the office without a departure time/);
    expect(s.blocked.join("\n")).toMatch(/wed 9: 0h30 of work has no code yet/);
    const open = WEEK.map(officeDay);
    open[3] = { ...open[3], officeOut: null };
    const early = suggestBooking(ctxWith({ days: open, todayISO: "2026-12-10", nowMin: 12 * 60 }), "2026-12-07");
    expect(early.blocked.join("\n")).toMatch(/isn't over yet \(fri 11 still to come\)/);
    expect(early.blocked.join("\n")).toMatch(/thu 10 is still running/);
  });

  it("suggests 8h a day in quarter hours and books it with bankAfter", () => {
    const ctx = ctxWith();
    const draft = draftFrom(ctx);
    for (const d of WEEK) expect(draft.lines.filter((l) => l.date === d).reduce((s, l) => s + l.minutes, 0)).toBe(480);
    expect(draft.lines.every((l) => l.minutes % 15 === 0)).toBe(true);
    const res = book(ctx, draft, { now: 1000 });
    expect(res.errors).toEqual([]);
    expect(res.path).toBe("hours/bookings/2026/2026-12-07.json");
    const file = parseFile(res.content, res.path);
    expect(file).toMatchObject({ weekStart: "2026-12-07", by: "claude", confirmedAt: 1000, gapMode: { kind: "proportional" } });
    const booked = (id) => draft.lines.filter((l) => l.codeId === id).reduce((s, l) => s + l.minutes, 0);
    expect(file.bankAfter).toEqual(
      Object.fromEntries(Object.entries({ alg: 60 + file.earned.alg - booked("alg"), dev: file.earned.dev - booked("dev") }).filter(([, v]) => v))
    );
  });

  it("checks labels, their weekly maximum, codes and quarter hours", () => {
    const ctx = ctxWith();
    const draft = draftFrom(ctx);
    const algLines = draft.lines.filter((l) => l.codeId === "alg");
    for (const l of algLines) Object.assign(l, { label: "320", note: "course" });
    const tooMuch = book(ctx, draft).errors.join("\n");
    expect(tooMuch).toMatch(/320 on Blenddata · Algemeen \[240\]: \d+h\d\d booked, at most 4h00 a week/);

    const ok = draftFrom(ctx);
    ok.lines.find((l) => l.codeId === "alg").label = "320";
    expect(book(ctx, ok).errors).toEqual([]);

    const bad = draftFrom(ctx);
    bad.lines.find((l) => l.codeId === "dev").label = "320";
    bad.lines.push({ date: "2026-12-07", codeId: "old", minutes: 15 }, { date: "2026-12-08", codeId: "nope", minutes: 10 });
    const errs = book(ctx, bad).errors.join("\n");
    expect(errs).toMatch(/"320" isn't a label of Klant · Development \(it has none\)/);
    expect(errs).toMatch(/Klant · Old \(archived\) is archived/);
    expect(errs).toMatch(/"nope" isn't in codes.json/);
    expect(errs).toMatch(/0h10 isn't whole quarter hours/);
    expect(errs).toMatch(/mon 7: booked 8h15, needs 8h/);
  });

  it("refuses booked weeks, and re-books only the latest booked week", () => {
    const ctx0 = ctxWith();
    const first = book(ctx0, draftFrom(ctx0), { now: 1 }).booking;
    const ctx = ctxWith({ bookings: [first] });
    expect(book(ctx, draftFrom(ctx)).errors.join()).toMatch(/already booked — run with --rebook/);
    expect(book(ctx, draftFrom(ctx), { rebook: true }).errors).toEqual([]);
    const later = { ...first, weekStart: "2026-12-14", lines: [], confirmedAt: 2 };
    const ctx2 = ctxWith({ bookings: [first, later], todayISO: "2026-12-20" });
    expect(book(ctx2, draftFrom(ctx2), { rebook: true }).errors.join()).toMatch(/only the latest booked week can be re-booked/);
  });

  it("chains the bank from the latest bankAfter, else from the opening balance", () => {
    const w49 = { weekStart: "2026-11-30", lines: [{ date: "2026-11-30", codeId: "dev", minutes: 480 }], gapMode: { kind: "proportional" }, earned: { dev: 500 }, confirmedAt: 1 };
    const w48 = { ...w49, weekStart: "2026-11-23" }; // before the opening: doesn't count
    let r = bankBefore(ctxWith({ bookings: [w48, w49] }), "2026-12-07");
    expect(r.bank).toEqual({ alg: 60, dev: 20 });
    expect(r.basis).toMatch(/opening balance plus 2 booking/);
    r = bankBefore(ctxWith({ bookings: [w48, { ...w49, bankAfter: { dev: -15 } }, { ...w49, weekStart: "2026-12-07", bankAfter: undefined }] }), "2026-12-14");
    expect(r.bank).toEqual({ dev: 5 });
    expect(r.basis).toMatch(/after the booking of wk 49.* plus 1 later booking/);
  });

  it("shows a day, projecting today up to now", () => {
    const ctx = ctxWith({ days: [{ date: "2026-12-11", officeIn: "08:30", segments: [{ start: "09:00", end: null, codeId: "dev" }] }], nowMin: 11 * 60 });
    const r = dayReport(ctx, "2026-12-11");
    expect(r.paid).toBe(150 - 30);
    expect(r.loggedByCode).toEqual({ dev: 120 });
    expect(r.segments[0].minutes).toBe(120);
    expect(hm(-75)).toBe("−1h15");
  });
});
