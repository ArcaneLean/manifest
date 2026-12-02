import { describe, it, expect } from "vitest";
import { paidMinutes, loggedMinutes, loggedByCode, officeMinutes, dayStatus, dayKind, withNote, hasNotes, shouldKeepDay, unassignedMinutes, unassignedGroups, assignSegments, withPick, recentNotes, NO_CODE } from "./day.js";

const seg = (start, end, codeId = "a") => ({ start, end, codeId });

describe("paidMinutes", () => {
  it("home day counts only logged work, not breaks or gaps", () => {
    const day = { date: "2026-09-22", segments: [seg("08:30", "12:00"), seg("12:00", "12:45", null), seg("13:00", "16:45")] };
    expect(loggedMinutes(day)).toBe(210 + 225);
    expect(paidMinutes(day)).toBe(435);
  });

  it("office day pays arrival→departure minus 30m lunch, whatever was logged", () => {
    const day = { date: "2026-09-22", officeIn: "08:00", officeOut: "17:05", segments: [seg("08:20", "12:00"), seg("13:10", "16:40")] };
    expect(paidMinutes(day)).toBe(545 - 30);
    expect(loggedMinutes(day)).toBe(220 + 210);
  });

  it("lunch toggled off deducts nothing", () => {
    const day = { date: "x", officeIn: "08:00", officeOut: "12:30", officeLunch: false, segments: [] };
    expect(paidMinutes(day)).toBe(270);
  });

  it("mixed day adds logged work outside the office span, clipping straddling segments", () => {
    const day = {
      date: "x",
      officeIn: "08:00",
      officeOut: "12:30",
      officeLunch: false,
      segments: [seg("07:30", "08:30"), seg("08:30", "12:30"), seg("13:30", "17:00", "b")],
    };
    // office 270 + 30 before arrival + 210 at home
    expect(paidMinutes(day)).toBe(270 + 30 + 210);
    expect(dayKind(day)).toBe("office+home");
  });

  it("lunch can make paid lower than logged on a fully logged office day", () => {
    const day = { date: "x", officeIn: "08:00", officeOut: "16:00", segments: [seg("08:00", "16:00")] };
    expect(paidMinutes(day)).toBe(450);
    expect(loggedMinutes(day)).toBe(480);
  });

  it("leave pays nothing", () => {
    expect(paidMinutes({ date: "x", dayOff: "leave", segments: [seg("08:00", "09:00")] })).toBe(0);
  });

  it("projects open segments and an open office visit to now", () => {
    const day = { date: "x", officeIn: "08:00", segments: [seg("08:15", null)] };
    expect(paidMinutes(day, { nowMin: 10 * 60 })).toBe(120 - 30);
    expect(loggedMinutes(day, 10 * 60)).toBe(105);
    expect(paidMinutes(day)).toBe(0);
  });

  it("office time never goes negative on a short visit with lunch on", () => {
    expect(officeMinutes({ officeIn: "08:00", officeOut: "08:20" })).toBe(0);
  });

  it("ignores zero-length segments", () => {
    expect(loggedByCode({ segments: [seg("07:40", "07:40"), seg("07:40", "09:00", "b")] })).toEqual({ b: 80 });
  });
});

describe("dayStatus", () => {
  it("flags a past day left running as incomplete", () => {
    const day = { segments: [seg("08:00", null)] };
    expect(dayStatus(day, { isPast: true })).toBe("incomplete");
    expect(dayStatus(day, { isToday: true })).toBe("open");
    expect(dayStatus({ officeIn: "08:00", segments: [] }, { isPast: true })).toBe("incomplete");
    expect(dayStatus({ segments: [seg("08:00", "09:00")] }, { isPast: true })).toBe("done");
    expect(dayStatus(null, { isPast: true })).toBe("empty");
    expect(dayStatus({ dayOff: "leave", segments: [] })).toBe("leave");
  });
});

describe("notes", () => {
  it("withNote trims, and removes the field when empty", () => {
    expect(withNote(seg("09:00", "10:00"), "  call with infra ")).toEqual({ ...seg("09:00", "10:00"), note: "call with infra" });
    expect(withNote({ ...seg("09:00", "10:00"), note: "old" }, "   ")).toEqual(seg("09:00", "10:00"));
    expect(withNote({ date: "x", note: "old" }, undefined)).toEqual({ date: "x" });
  });

  it("a note-only day is kept, but still counts as empty for the Hours math", () => {
    const day = { date: "2026-09-22", note: "release day", segments: [] };
    expect(hasNotes(day)).toBe(true);
    expect(shouldKeepDay(day)).toBe(true);
    expect(dayStatus(day, { isPast: true })).toBe("empty");
    expect(shouldKeepDay({ date: "2026-09-22", segments: [] })).toBe(false);
  });

  it("notes don't change paid or logged", () => {
    const plain = { date: "x", officeIn: "08:00", officeOut: "16:30", segments: [seg("08:00", "12:00"), seg("12:30", "16:30")] };
    const noted = { ...plain, note: "n", segments: plain.segments.map((s) => ({ ...s, note: "really client A" })) };
    expect(paidMinutes(noted)).toBe(paidMinutes(plain));
    expect(loggedByCode(noted)).toEqual(loggedByCode(plain));
    expect(hasNotes(noted)).toBe(true);
  });
});

describe("no-code-yet segments", () => {
  const nc = (start, end, note) => ({ start, end, codeId: null, unassigned: true, ...(note ? { note } : {}) });

  it("count as paid on a home day, but aren't logged on any code", () => {
    const day = { date: "x", segments: [seg("09:00", "10:00"), nc("10:00", "11:30", "bug"), seg("11:30", "12:00", null)] };
    expect(paidMinutes(day)).toBe(150);
    expect(loggedMinutes(day)).toBe(60);
    expect(unassignedMinutes(day)).toBe(90);
  });

  it("an open one projects to now", () => {
    const day = { date: "x", segments: [nc("09:00", null)] };
    expect(unassignedMinutes(day, 9 * 60 + 40)).toBe(40);
  });

  it("group by note (case-insensitive) and assign in one go", () => {
    const day = { date: "x", segments: [nc("09:00", "10:00", "Bug"), nc("10:00", "10:30", "review"), nc("10:30", "11:00", "bug"), nc("11:00", "11:15")] };
    const groups = unassignedGroups(day);
    expect(groups).toEqual([
      { note: "Bug", minutes: 90, indexes: [0, 2] },
      { note: "review", minutes: 30, indexes: [1] },
      { note: "", minutes: 15, indexes: [3] },
    ]);
    const next = assignSegments(day, groups[0].indexes, "a");
    expect(next.segments[0]).toEqual({ start: "09:00", end: "10:00", codeId: "a", note: "Bug" });
    expect(loggedByCode(next)).toEqual({ a: 90 });
    expect(unassignedMinutes(next)).toBe(45);
  });

  it("withPick: break drops the task link, no-code keeps it", () => {
    const s = { start: "09:00", end: null, codeId: "a", taskId: "t" };
    expect(withPick(s, null)).toEqual({ start: "09:00", end: null, codeId: null });
    expect(withPick(s, NO_CODE)).toEqual({ start: "09:00", end: null, codeId: null, unassigned: true, taskId: "t" });
    expect(withPick(nc("09:00", null), "b")).toEqual({ start: "09:00", end: null, codeId: "b" });
  });
});

describe("recentNotes", () => {
  it("newest first, unique, work segments only, with the code last used", () => {
    const worklog = {
      "2026-12-01": { segments: [{ start: "09:00", end: "10:00", codeId: "a", note: "Bug" }, { start: "10:00", end: "11:00", codeId: "a", note: "old" }] },
      "2026-12-02": {
        segments: [
          { start: "09:00", end: "10:00", codeId: null, unassigned: true, note: "bug" },
          { start: "10:00", end: "10:30", codeId: null, note: "coffee" },
          { start: "10:30", end: null, codeId: "b", note: "review" },
        ],
      },
    };
    expect(recentNotes(worklog)).toEqual([
      { note: "review", pick: "b" },
      { note: "bug", pick: NO_CODE },
      { note: "old", pick: "a" },
    ]);
    expect(recentNotes(worklog, { exclude: "Review", limit: 1 })).toEqual([{ note: "bug", pick: NO_CODE }]);
  });
});
