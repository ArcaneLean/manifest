// The data project's calculator is a committed bundle: fail while it's stale,
// and run it the way Claude does — node, on a copy of the files, a UTC clock.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildCalculator, OUT } from "../../../scripts/build-cli.mjs";
import CALCULATOR from "../sync/hours/tools/hours.mjs?raw";

describe("hours/tools/hours.mjs", () => {
  it("is up to date with the Hours code (npm run build:cli)", async () => {
    expect(fs.readFileSync(OUT, "utf8") === (await buildCalculator())).toBe(true);
    expect(CALCULATOR).toContain("don't edit");
  });

  it("runs on a copy of the data folder", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hours-"));
    const put = (p, v) => {
      fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      fs.writeFileSync(path.join(dir, p), typeof v === "string" ? v : JSON.stringify(v));
    };
    put("hours/tools/hours.mjs", fs.readFileSync(OUT, "utf8"));
    put("hours/codes.json", { dev: { id: "dev", projectId: "p", name: "Dev" } });
    put("hours/projects.json", { p: { id: "p", name: "Proj" } });
    // The old month file and a new day file are both read.
    put("hours/worklog/2026-12.json", { "2026-12-07": { date: "2026-12-07", segments: [{ start: "09:00", end: "17:00", codeId: "dev" }] } });
    put("hours/days/2026/2026-12-08.json", { date: "2026-12-08", segments: [{ start: "09:00", end: "17:00", codeId: "dev" }] });
    for (const d of ["09", "10", "11"]) put(`hours/days/2026/2026-12-${d}.json`, { date: `2026-12-${d}`, segments: [{ start: "09:00", end: "17:00", codeId: "dev" }] });
    const run = (...args) => execFileSync(process.execPath, ["hours/tools/hours.mjs", ...args], { cwd: dir, env: { ...process.env, TZ: "UTC" }, encoding: "utf8" });
    expect(run("week", "2026-12-07", "--today", "2026-12-12")).toMatch(/paid 40h00 · logged 40h00/);
    const sug = JSON.parse(run("suggest", "2026-12-07", "--today", "2026-12-12", "--json"));
    expect(sug.blocked).toEqual([]);
    put("draft.json", sug.draft);
    const out = run("book", "draft.json", "--today", "2026-12-12", "--write");
    expect(out).toMatch(/create hours\/bookings\/2026\/2026-12-07.json/);
    const file = JSON.parse(fs.readFileSync(path.join(dir, "hours/bookings/2026/2026-12-07.json"), "utf8"));
    expect(file.lines).toHaveLength(5);
    expect(run("bank")).toMatch(/after the booking of wk 50/);
    fs.rmSync(dir, { recursive: true });
  });
});
