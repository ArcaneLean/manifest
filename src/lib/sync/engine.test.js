import { describe, it, expect } from "vitest";
import { syncAll } from "./engine.js";
import { fakeRemote, fakeLocal } from "./testing.js";
import { serializeFile } from "./files.js";
import { hoursDomain } from "./hours/index.js";
import { tasksDomain } from "./tasks/index.js";
import { ledgerDomain } from "./ledger/index.js";

// The domains without the app-owned README/summary, unless a test asks for them.
const bare = (d) => ({ ...d, readme: undefined, buildSummary: undefined });
const HOURS = bare(hoursDomain);
const FULL = { domains: [{ ...hoursDomain, readme: "# hi\n" }] };

const CODE = { id: "c1", projectId: "p1", name: "billable", code: "", archived: false };
const PROJECT = { id: "p1", name: "HQPack", color: "#fff" };
const seg = (start, end, extra = {}) => ({ start, end, codeId: "c1", ...extra });
const day = (date, segments, extra = {}) => ({ date, segments, ...extra });
const DEC = "hours/worklog/2026-12.json";

function setup(localStores, remoteFiles) {
  const remote = fakeRemote(remoteFiles);
  const local = fakeLocal({ projects: [PROJECT], bookingcodes: [CODE], ...localStores });
  const run = (extra = {}) => syncAll({ remote, local, todayISO: "2026-12-10", domains: [HOURS], ...extra });
  return { remote, local, run };
}

describe("syncAll · hours", () => {
  it("first connect uploads everything in one commit", async () => {
    const { remote, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "17:00")]), day("2026-11-03", [])] });
    const res = await run(FULL);
    expect(remote.commits).toHaveLength(1);
    expect(Object.keys(remote.files).sort()).toEqual([
      "hours/README.md",
      "hours/codes.json",
      "hours/projects.json",
      "hours/summary.json",
      "hours/worklog/2026-11.json",
      DEC,
    ]);
    expect(remote.json(DEC)["2026-12-09"].segments).toHaveLength(1);
    expect(res.pushed).toContain(DEC);
    expect(remote.json("hours/summary.json").bank.totalMinutes).toBe(0);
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

  it("pulls a day Claude rewrote and pushes a day edited on the phone, in the same file", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")]), day("2026-12-10", [seg("09:00", "10:00")])] });
    await run();
    const file = remote.json(DEC);
    file["2026-12-09"] = day("2026-12-09", [seg("09:00", "12:00"), seg("13:00", "17:00", { codeId: null, unassigned: true, note: "pipeline" })], {
      timeline: { by: "claude", at: "x", summary: "s", before: { segments: [seg("09:00", "12:00")] } },
    });
    await remote.put(DEC, JSON.stringify(file)); // Claude's own formatting
    local.set("worklog", day("2026-12-10", [seg("09:00", "11:00")]));

    const res = await run();
    expect(res.pulled).toBe(1);
    expect(res.conflicts).toEqual([]);
    expect(local.get("worklog", "2026-12-09").segments).toHaveLength(2);
    expect(remote.json(DEC)["2026-12-10"].segments[0].end).toBe("11:00");
    expect(remote.json(DEC)["2026-12-09"].timeline.by).toBe("claude");
  });

  it("repo wins on a day changed on both sides, and reports the phone's version", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(DEC, serializeFile({ "2026-12-09": day("2026-12-09", [seg("08:00", "12:00")]) }));
    local.set("worklog", day("2026-12-09", [seg("09:00", "13:00")]));
    const res = await run();
    expect(local.get("worklog", "2026-12-09").segments[0].start).toBe("08:00");
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]).toMatchObject({ store: "worklog", key: "2026-12-09" });
    expect(res.conflicts[0].local.segments[0].end).toBe("13:00");
  });

  it("refuses an invalid day from the repo without losing the local one", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(DEC, serializeFile({ "2026-12-09": day("2026-12-09", [seg("09:00", "12:00", { codeId: "nope" })]) }));
    const res = await run();
    expect(res.invalid).toEqual([expect.objectContaining({ key: "2026-12-09", error: expect.stringContaining("nope") })]);
    expect(local.get("worklog", "2026-12-09").segments[0].codeId).toBe("c1");
    expect(remote.json(DEC)["2026-12-09"].segments[0].codeId).toBe("nope");
    // Still reported on the next round, still not pushed over.
    const again = await run();
    expect(again.invalid).toHaveLength(1);
    expect(remote.json(DEC)["2026-12-09"].segments[0].codeId).toBe("nope");
  });

  it("reports a file that isn't JSON and leaves it alone", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(DEC, "{ oops");
    local.set("worklog", day("2026-12-09", [seg("09:00", "14:00")]));
    const res = await run();
    expect(res.invalid[0]).toMatchObject({ path: DEC, key: null });
    expect(remote.files[DEC].text).toBe("{ oops");
  });

  it("starts over when the project changes during the round", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    local.set("worklog", day("2026-12-10", [seg("09:00", "10:00")]));
    remote.beforeCommit = () => remote.put(DEC, serializeFile({ "2026-12-09": day("2026-12-09", [seg("07:00", "12:00")]) }));
    await run();
    expect(local.get("worklog", "2026-12-09").segments[0].start).toBe("07:00");
    expect(Object.keys(remote.json(DEC)).sort()).toEqual(["2026-12-09", "2026-12-10"]);
  });

  it("never overwrites a local edit made while the round runs", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    await remote.put(DEC, serializeFile({ "2026-12-09": day("2026-12-09", [seg("08:00", "12:00")]) }));
    local.beforeApply = () => local.set("worklog", day("2026-12-09", [seg("09:00", "18:00")]));
    const res = await run();
    expect(res.skipped).toBe(1);
    expect(local.get("worklog", "2026-12-09").segments[0].end).toBe("18:00");
    // Next round pushes it.
    await run();
    expect(remote.json(DEC)["2026-12-09"].segments[0].end).toBe("18:00");
  });

  it("stops rather than delete local data when the data folder vanished", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run();
    for (const p of Object.keys(remote.files)) delete remote.files[p];
    await expect(run()).rejects.toMatchObject({ kind: "missing" });
    expect(local.get("worklog", "2026-12-09")).toBeTruthy();
  });

  it("rewrites the summary only when its numbers change", async () => {
    const { remote, local, run } = setup({ worklog: [day("2026-12-09", [seg("09:00", "12:00")])] });
    await run({ domains: [{ ...HOURS, buildSummary: hoursDomain.buildSummary }] });
    await run({ domains: [{ ...HOURS, buildSummary: hoursDomain.buildSummary }] });
    expect(remote.commits).toHaveLength(1);
    local.set("worklog", day("2026-12-09", [seg("09:00", "13:00")]));
    await run({ domains: [{ ...HOURS, buildSummary: hoursDomain.buildSummary }] });
    expect(remote.commits).toHaveLength(2);
    const week = remote.json("hours/summary.json").weeks[0];
    expect(week).toMatchObject({ weekStart: "2026-12-07", status: "current", paidMinutes: 240, loggedMinutes: 240 });
  });
});
