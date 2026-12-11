import { describe, it, expect } from "vitest";
import { syncAll } from "./engine.js";
import { fakeRemote, fakeLocal } from "./testing.js";
import { serializeFile } from "./files.js";
import { defineDomain } from "./files.js";
import { hoursDomain, legacyHoursLayout } from "./hours/index.js";

// Hours without its app-owned README and calculator, unless a test asks for them.
const HOURS = { ...hoursDomain, readme: undefined, ownedFiles: undefined };
const FULL = { domains: [{ ...hoursDomain, readme: "# hi\n", ownedFiles: { "hours/tools/hours.mjs": "// calc\n" } }] };

// The previous release's Hours layout (month files, one bookings file), for
// building the state an existing install is in before the update.
const OLD_LAYOUT = defineDomain({
  id: "hours",
  label: "Hours",
  dir: "hours",
  stores: { ...hoursDomain.stores, ...legacyHoursLayout.stores },
  rank: { bookingcodes: 0, worklog: 2, bookings: 2 },
  validatorFor: hoursDomain.validatorFor,
  recordLabel: hoursDomain.recordLabel,
});

const CODE = { id: "c1", projectId: "p1", name: "billable", code: "", archived: false };
const PROJECT = { id: "p1", name: "HQPack", color: "#fff" };
const seg = (start, end, extra = {}) => ({ start, end, codeId: "c1", ...extra });
const day = (date, segments, extra = {}) => ({ date, segments, ...extra });
const dayPath = (date) => `hours/days/${date.slice(0, 4)}/${date}.json`;
const bookingPath = (week) => `hours/bookings/${week.slice(0, 4)}/${week}.json`;
const BOOKING = { weekStart: "2026-11-30", lines: [{ date: "2026-12-01", codeId: "c1", minutes: 480 }], gapMode: { kind: "proportional" }, earned: { c1: 480 }, confirmedAt: 1 };

function setup(localStores, remoteFiles) {
  const remote = fakeRemote(remoteFiles);
  const local = fakeLocal({ projects: [PROJECT], bookingcodes: [CODE], ...localStores });
  const run = (extra = {}) => syncAll({ remote, local, todayISO: "2026-12-10", domains: [HOURS], ...extra });
  return { remote, local, run };
}

describe("syncAll · hours", () => {
  it("first connect uploads everything in one commit, a file per day and per booked week", async () => {
    const { remote, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "17:00")]), day("2026-11-03", [])], bookings: [BOOKING] });
    const res = await run(FULL);
    expect(remote.commits).toHaveLength(1);
    expect(Object.keys(remote.files).sort()).toEqual([
      "hours/README.md",
      bookingPath("2026-11-30"),
      "hours/codes.json",
      dayPath("2026-11-03"),
      dayPath("2026-12-09"),
      "hours/projects.json",
      "hours/tools/hours.mjs",
    ]);
    // A one-record file is the record itself.
    expect(remote.json(dayPath("2026-12-09")).segments).toHaveLength(1);
    expect(remote.json(bookingPath("2026-11-30")).weekStart).toBe("2026-11-30");
    expect(res.pushed).toContain(dayPath("2026-12-09"));
  });

  it("does nothing on a second round with no changes", async () => {
    const { remote, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "17:00")])] });
    await run(FULL);
    const fetches = remote.calls.getFile;
    const res = await run(FULL);
    expect(remote.commits).toHaveLength(1);
    expect(remote.calls.getFile).toBe(fetches);
    expect(res).toMatchObject({ pushed: [], pulled: 0, conflicts: [], invalid: [] });
  });

  it("pulls a day Claude wrote, in its own formatting, and a new day file", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(
      dayPath("2026-12-09"),
      JSON.stringify(day("2026-12-09", [seg("09:00", "12:00"), seg("13:00", "17:00", { codeId: null, unassigned: true, note: "pipeline" })], { timeline: { by: "claude", at: "x", summary: "s", before: { segments: [] } } }))
    );
    await remote.put(dayPath("2026-12-10"), JSON.stringify({ date: "2026-12-10", officeIn: "08:05", segments: [] }));
    const res = await run();
    expect(res.pulled).toBe(2);
    expect(local.get("worklog", "2026-12-09").segments).toHaveLength(2);
    expect(local.get("worklog", "2026-12-10").officeIn).toBe("08:05");
  });

  it("pulls a booking Claude wrote, with labels and notes, and refuses one on an unknown code", async () => {
    const { remote, local, run } = setup({});
    await run();
    const ok = { ...BOOKING, lines: [{ date: "2026-12-01", codeId: "c1", minutes: 240 }, { date: "2026-12-01", codeId: "c1", minutes: 240, label: "320", note: "BLE-1364" }], bankAfter: { c1: 0 } };
    await remote.put(bookingPath("2026-11-30"), JSON.stringify(ok));
    await remote.put(bookingPath("2026-12-07"), JSON.stringify({ ...BOOKING, weekStart: "2026-12-07", lines: [{ date: "2026-12-08", codeId: "nope", minutes: 480 }] }));
    const res = await run();
    expect(local.get("bookings", "2026-11-30").lines[1]).toMatchObject({ label: "320", note: "BLE-1364" });
    expect(local.get("bookings", "2026-12-07")).toBeUndefined();
    expect(res.invalid).toEqual([expect.objectContaining({ key: "2026-12-07", error: expect.stringContaining("nope") })]);
  });

  it("deletes a day locally when Claude deletes its file, and the file when the phone deletes the day", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-08", []), day("2026-12-09", [])] });
    await run();
    delete remote.files[dayPath("2026-12-08")];
    local.remove("worklog", "2026-12-09");
    await run();
    expect(local.get("worklog", "2026-12-08")).toBeUndefined();
    expect(remote.files[dayPath("2026-12-09")]).toBeUndefined();
  });

  it("repo wins on a day changed on both sides, and reports the phone's version", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(dayPath("2026-12-09"), serializeFile(day("2026-12-09", [seg("08:00", "12:00")])));
    local.set("worklog", day("2026-12-09", [seg("09:00", "13:00")]));
    const res = await run();
    expect(local.get("worklog", "2026-12-09").segments[0].start).toBe("08:00");
    expect(res.conflicts).toEqual([expect.objectContaining({ store: "worklog", key: "2026-12-09" })]);
  });

  it("refuses an invalid day from the repo without losing the local one", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(dayPath("2026-12-09"), serializeFile(day("2026-12-09", [seg("09:00", "12:00", { codeId: "nope" })])));
    const res = await run();
    expect(res.invalid).toEqual([expect.objectContaining({ key: "2026-12-09", error: expect.stringContaining("nope") })]);
    expect(local.get("worklog", "2026-12-09").segments[0].codeId).toBe("c1");
    expect((await run()).invalid).toHaveLength(1);
    expect(remote.json(dayPath("2026-12-09")).segments[0].codeId).toBe("nope");
  });

  it("refuses a day file whose date doesn't match its name", async () => {
    const { remote, local, run } = setup({});
    await run();
    await remote.put(dayPath("2026-12-10"), JSON.stringify({ date: "2026-12-11", segments: [] }));
    const res = await run();
    expect(res.invalid[0].error).toMatch(/doesn't match/);
    expect(local.data.worklog).toHaveLength(0);
  });

  it("reports a file that isn't JSON and leaves it alone", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(dayPath("2026-12-09"), "{ oops");
    local.set("worklog", day("2026-12-09", [seg("09:00", "14:00")]));
    const res = await run();
    expect(res.invalid[0]).toMatchObject({ path: dayPath("2026-12-09"), key: null });
    expect(remote.files[dayPath("2026-12-09")].text).toBe("{ oops");
  });

  it("starts over when the same file changes in the project during the round", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    local.set("worklog", day("2026-12-10", [seg("09:00", "10:00")]));
    // Claude creates the same day while the phone's round runs: the phone's
    // create is refused, the round restarts, and the project's day wins.
    remote.beforeCommit = () => remote.put(dayPath("2026-12-10"), serializeFile(day("2026-12-10", [seg("07:00", "12:00")])));
    const res = await run();
    expect(local.get("worklog", "2026-12-10").segments[0].start).toBe("07:00");
    expect(res.conflicts).toEqual([expect.objectContaining({ key: "2026-12-10" })]);
  });

  it("never overwrites a local edit made while the round runs", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(dayPath("2026-12-09"), serializeFile(day("2026-12-09", [seg("08:00", "12:00")])));
    local.beforeApply = () => local.set("worklog", day("2026-12-09", [seg("09:00", "18:00")]));
    const res = await run();
    expect(res.skipped).toBe(1);
    await run();
    expect(remote.json(dayPath("2026-12-09")).segments[0].end).toBe("18:00");
  });

  it("stops rather than delete local data when the data folder vanished", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    for (const p of Object.keys(remote.files)) delete remote.files[p];
    await expect(run()).rejects.toMatchObject({ kind: "missing" });
    expect(local.get("worklog", "2026-12-09")).toBeTruthy();
  });
});

describe("syncAll · hours layout migration", () => {
  const legacy = (localStores, files) => setup(localStores, files);
  // What the previous app version left behind: month files, bookings.json,
  // summary.json, and sync state for them.
  async function oldProject(t) {
    await t.remote.put("hours/worklog/2026-12.json", serializeFile({ "2026-12-09": day("2026-12-09", [seg("09:00", "12:00")]), "2026-12-10": day("2026-12-10", []) }));
    await t.remote.put("hours/bookings.json", serializeFile({ "2026-11-30": BOOKING }));
    await t.remote.put("hours/summary.json", "{}\n");
    await t.remote.put("hours/codes.json", serializeFile({ c1: CODE }));
  }

  it("moves months and bookings into per-day and per-week files, deleting the old ones in one commit", async () => {
    const t = legacy({ worklog: [day("2026-12-09", [seg("09:00", "12:00")]), day("2026-12-10", [])], bookings: [BOOKING] });
    await oldProject(t);
    const res = await t.run(FULL);
    const paths = Object.keys(t.remote.files).sort();
    expect(paths).not.toContain("hours/worklog/2026-12.json");
    expect(paths).not.toContain("hours/bookings.json");
    expect(paths).not.toContain("hours/summary.json");
    expect(paths).toEqual(expect.arrayContaining([dayPath("2026-12-09"), dayPath("2026-12-10"), bookingPath("2026-11-30")]));
    expect(t.remote.commits).toHaveLength(1);
    expect(res.conflicts).toEqual([]);
    // Settled: nothing more to do.
    await t.run(FULL);
    expect(t.remote.commits).toHaveLength(1);
  });

  it("keeps a timeline Claude wrote into the old month file the phone hadn't pulled yet", async () => {
    const t = legacy({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    // The old app synced the month file (it's the base)...
    await t.run({ domains: [OLD_LAYOUT] });
    // ...then Claude rewrote the day there, before the phone updated.
    const month = t.remote.json("hours/worklog/2026-12.json");
    month["2026-12-09"] = day("2026-12-09", [seg("08:00", "12:00")], { timeline: { by: "claude" } });
    await t.remote.put("hours/worklog/2026-12.json", serializeFile(month));
    await t.run();
    expect(t.local.get("worklog", "2026-12-09").segments[0].start).toBe("08:00");
    expect(t.remote.json(dayPath("2026-12-09")).timeline.by).toBe("claude");
    expect(t.remote.files["hours/worklog/2026-12.json"]).toBeUndefined();
  });

  it("migrates on a device that has no codes yet (they arrive in the same round)", async () => {
    const t = legacy({ bookingcodes: [], projects: [] });
    await oldProject(t);
    const res = await t.run();
    expect(res.invalid).toEqual([]);
    expect(t.remote.files["hours/worklog/2026-12.json"]).toBeUndefined();
    expect(t.remote.files["hours/bookings.json"]).toBeUndefined();
    expect(t.remote.json(dayPath("2026-12-09")).segments).toHaveLength(1);
    expect(t.local.get("bookings", "2026-11-30").lines).toHaveLength(1);
    expect(t.local.get("bookingcodes", "c1")).toBeTruthy();
  });

  it("keeps an old file that holds a record it can't move", async () => {
    const t = legacy({});
    await t.remote.put("hours/codes.json", serializeFile({ c1: CODE }));
    await t.remote.put("hours/worklog/2026-12.json", serializeFile({ "2026-12-09": day("2026-12-09", [seg("09:00", "12:00", { codeId: "nope" })]) }));
    const res = await t.run();
    expect(t.remote.files["hours/worklog/2026-12.json"]).toBeTruthy();
    expect(res.invalid[0].error).toMatch(/kept until fixed/);
  });
});
