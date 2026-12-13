import { describe, it, expect } from "vitest";
import { syncAll } from "./engine.js";
import { fakeRemote, fakeLocal } from "./testing.js";
import { serializeFile } from "./files.js";
import { DOMAINS, ROOT_README } from "./domains.js";
import { hoursDomain } from "./hours/index.js";
import { tasksDomain, validateTask, validateTemplate, validateTag } from "./tasks/index.js";
import { ledgerDomain, validateBalance, validateLine, validateDebt, validateAccount } from "./ledger/index.js";
import { plannerDomain } from "./planner/index.js";
import { buildLedgerSummary } from "./ledger/summary.js";
import { nextAnchorDate } from "../templateAnchors.js";
import { toISO } from "../dateUtils.js";

const TAG = { id: "t1", name: "home", color: "#6b8fb5" };
const task = (id, extra = {}) => ({ id, text: `task ${id}`, done: false, urgent: false, important: true, tags: ["t1"], startDate: null, dueDate: null, templateId: null, createdAt: 1, completedAt: null, ...extra });
const ACCOUNT = { id: "a1", name: "Betaal", type: "checking", available: true, order: 1, createdAt: 1 };
const LINE = { id: "l1", category: "Salaris", kind: "income", nature: "fixed", status: "fixed", rules: [{ id: "r1", amount: 300000, every: 1, from: "2026-01" }], overrides: {}, order: 1, createdAt: 1 };
const balance = (month, amount) => ({ key: `${month}|a1`, month, accountId: "a1", amount, checkedOn: `${month}-28` });

function setup(localStores, domains = DOMAINS) {
  const remote = fakeRemote();
  const local = fakeLocal(localStores);
  const run = (extra = {}) => syncAll({ remote, local, domains, todayISO: "2026-12-10", ...extra });
  return { remote, local, run };
}

describe("syncAll · every domain", () => {
  it("first connect uploads all three apps, their READMEs and summaries in one commit", async () => {
    const { remote, run } = setup({
      tasks: [task("x1")],
      tags: [TAG],
      finAccounts: [ACCOUNT],
      finBalances: [balance("2026-11", 150000)],
      finLines: [LINE],
    });
    await run({ rootReadme: ROOT_README });
    expect(remote.commits).toHaveLength(1);
    expect(Object.keys(remote.files).sort()).toEqual([
      "README.md",
      "hours/README.md",
      "hours/tools/hours.mjs",
      "ledger/README.md",
      "ledger/accounts.json",
      "ledger/balances/2026.json",
      "ledger/lines.json",
      "ledger/summary.json",
      "planner/days/README.md",
      "tasks/README.md",
      "tasks/tags.json",
      "tasks/tasks.json",
    ]);
    expect(remote.json("tasks/tasks.json").x1.text).toBe("task x1");
    expect(remote.json("ledger/summary.json").assets).toMatchObject({ balancesAsOf: "2026-11", total: 150000, available: 150000 });
    // Nothing changed: no second commit.
    await run({ rootReadme: ROOT_README });
    expect(remote.commits).toHaveLength(1);
  });

  it("pulls tasks Claude added and completed, and refuses a malformed one", async () => {
    const { remote, local, run } = setup({ tasks: [task("x1")], tags: [TAG] });
    await run();
    const file = remote.json("tasks/tasks.json");
    file.x1 = { ...file.x1, done: true, completedAt: 1765400000000 };
    file.x2 = task("x2", { text: "call the plumber", dueDate: "2026-12-12" });
    file.x3 = { id: "x3", text: "no flags" };
    await remote.put("tasks/tasks.json", JSON.stringify(file));
    const res = await run();
    expect(local.get("tasks", "x1").done).toBe(true);
    expect(local.get("tasks", "x2").dueDate).toBe("2026-12-12");
    expect(local.get("tasks", "x3")).toBeUndefined();
    expect(res.invalid).toEqual([expect.objectContaining({ domain: "tasks", key: "x3" })]);
    expect(res.pulledStores).toEqual(["tasks"]);
  });

  it("leaves a switched-off domain's files and bookkeeping alone", async () => {
    const { remote, local, run } = setup({ tasks: [task("x1")], finAccounts: [ACCOUNT] });
    await run();
    const ledgerText = remote.files["ledger/accounts.json"].text;
    local.set("finAccounts", { ...ACCOUNT, name: "renamed" });
    local.set("tasks", task("x2"));
    await run({ domains: [tasksDomain] });
    expect(remote.files["ledger/accounts.json"].text).toBe(ledgerText);
    expect(remote.json("tasks/tasks.json").x2).toBeTruthy();
    // Switched back on with its old base: the local edit is pushed, not lost.
    await run();
    expect(remote.json("ledger/accounts.json").a1.name).toBe("renamed");
  });

  it("stops rather than delete local data when one domain's folder vanished", async () => {
    const { remote, local, run } = setup({ tasks: [task("x1")], finAccounts: [ACCOUNT] });
    await run();
    for (const p of Object.keys(remote.files)) if (p.startsWith("ledger/")) delete remote.files[p];
    await expect(run()).rejects.toMatchObject({ kind: "missing", message: expect.stringContaining("Ledger") });
    expect(local.get("finAccounts", "a1")).toBeTruthy();
  });

  it("keeps syncing data when a summary can't be built", async () => {
    const broken = { ...ledgerDomain, buildSummary: () => { throw new Error("boom"); } };
    const { remote, run } = setup({ finAccounts: [ACCOUNT] }, [broken]);
    const res = await run();
    expect(remote.json("ledger/accounts.json").a1).toBeTruthy();
    expect(res.invalid).toEqual([expect.objectContaining({ path: "ledger/summary.json", error: expect.stringContaining("boom") })]);
  });

  it("the repo wins a task changed on both sides, reported with its domain", async () => {
    const { remote, local, run } = setup({ tasks: [task("x1")] }, [hoursDomain, tasksDomain]);
    await run();
    await remote.put("tasks/tasks.json", serializeFile({ x1: task("x1", { text: "from claude" }) }));
    local.set("tasks", task("x1", { text: "from phone" }));
    const res = await run();
    expect(local.get("tasks", "x1").text).toBe("from claude");
    expect(res.conflicts).toEqual([expect.objectContaining({ domain: "tasks", store: "tasks", key: "x1" })]);
  });
});

describe("task manager validation", () => {
  it("accepts what the app writes", () => {
    expect(validateTask(task("x1"), "x1")).toBe(null);
    expect(validateTask(task("x2", { estimatedMinutes: 10 }), "x2")).toBe(null);
    expect(validateTag(TAG, "t1")).toBe(null);
    expect(validateTemplate({ id: "p1", text: "bins", urgent: false, important: false, tags: [], recurring: { type: "weekly", days: [1], dateField: "due" } }, "p1")).toBe(null);
    expect(validateTemplate({ id: "p2", text: "one-off", urgent: false, important: false, tags: [], recurring: null }, "p2")).toBe(null);
  });
  it.each([
    ["a missing text", task("x", { text: "" })],
    ["tags that aren't a list", task("x", { tags: "home" })],
    ["a bad date", task("x", { dueDate: "12-12-2026" })],
    ["done as text", task("x", { done: "yes" })],
    ["an estimate with min above max", task("x", { estimate: { min: 60, max: 30 } })],
    ["an estimate in hours", task("x", { estimate: { min: 0.5, max: 1 } })],
    ["after as one id", task("x", { after: "y" })],
    ["an unknown when", task("x", { when: "night" })],
  ])("refuses a task with %s", (_, t) => expect(validateTask(t, "x")).toBeTruthy());
  it("accepts the planning fields", () => {
    expect(validateTask(task("x", { estimate: { min: 15, max: 45 }, after: ["y"], when: "evening" }), "x")).toBe(null);
    expect(validateTask(task("x", { estimate: null, after: null, when: null }), "x")).toBe(null);
  });
  it("refuses a weekly template without days", () => {
    expect(validateTemplate({ id: "p", text: "x", urgent: false, important: false, tags: [], recurring: { type: "weekly", days: [] } }, "p")).toBeTruthy();
  });
});

describe("ledger validation", () => {
  it("accepts what the app writes", () => {
    expect(validateAccount(ACCOUNT, "a1")).toBe(null);
    expect(validateBalance(balance("2026-11", 100), "2026-11|a1")).toBe(null);
    expect(validateLine(LINE, "l1")).toBe(null);
    expect(validateDebt({ id: "d1", name: "DUO", kind: "duo", rate: 0.0046, firstPaymentMonth: "2027-01", graceInterest: "compound", checks: [{ month: "2026-11", balance: 2000000 }], payments: {} }, "d1")).toBe(null);
  });
  it("refuses amounts that aren't whole cents and keys that don't match", () => {
    expect(validateBalance({ ...balance("2026-11", 10.5) }, "2026-11|a1")).toMatch(/cents/);
    expect(validateBalance({ ...balance("2026-11", 100), key: "2026-10|a1" }, "2026-10|a1")).toMatch(/key/);
    expect(validateLine({ ...LINE, rules: [{ amount: 1, every: 5, from: "2026-01" }] }, "l1")).toMatch(/every/);
  });
});

describe("ledger summary", () => {
  it("has net worth, the month's actual vs expected and a forecast", () => {
    const s = buildLedgerSummary(
      {
        finAccounts: [ACCOUNT],
        finBalances: [balance("2026-10", 100000), balance("2026-11", 150000)],
        finLines: [LINE],
        finActuals: [{ key: "2026-11|l1", month: "2026-11", lineId: "l1", amount: 290000 }],
        finMonths: [],
        finDebts: [],
      },
      "2026-12-10"
    );
    expect(s.netWorth).toBe(150000);
    expect(s.months[0]).toMatchObject({ month: "2026-11", actual: { income: 290000 }, expected: { income: 300000 } });
    expect(s.forecast.months[0]).toMatchObject({ month: "2026-12", net: 300000, available: 450000 });
    expect(s.nextMonthToClose).toBe("2026-11");
  });
});

describe("nextAnchorDate", () => {
  const weekly = { id: "w", recurring: { type: "weekly", days: [0] } }; // Mondays
  const today = new Date(2026, 11, 13); // Sunday 13 Dec
  it("is the first occurrence from today without a completed one", () => {
    expect(toISO(nextAnchorDate(weekly, [], today))).toBe("2026-12-14");
  });
  it("never repeats an occurrence completed early (e.g. by Claude)", () => {
    const done = [task("a", { templateId: "w", done: true, dueDate: "2026-12-14" })];
    expect(toISO(nextAnchorDate(weekly, done, today))).toBe("2026-12-21");
  });
  it("doesn't go back in time for an old completed occurrence", () => {
    const done = [task("a", { templateId: "w", done: true, dueDate: "2026-10-05" })];
    expect(toISO(nextAnchorDate(weekly, done, today))).toBe("2026-12-14");
  });
});

describe("syncAll · planner day notes", () => {
  const NOTE = "# Sun 13 Dec\n\n- [ ] Boodschappen\n- [ ] Eten plannen\n";

  it("pulls Claude's day notes as text and leaves the rest of planner/ alone", async () => {
    const { remote, local, run } = setup({}, [plannerDomain]);
    await remote.put("planner/README.md", "# Claude's own\n");
    await remote.put("planner/preferences.md", "prefs\n");
    await remote.put("planner/days/2026-12-13.md", NOTE);
    await remote.put("planner/days/notes.md", "not a day\n");
    const r = await run();
    expect(local.data.plannerDays).toEqual([{ date: "2026-12-13", text: NOTE }]);
    expect(r.invalid).toEqual([]);
    expect(remote.commits.flatMap((c) => c.paths)).toEqual(["planner/days/README.md"]);
    expect(remote.files["planner/README.md"].text).toBe("# Claude's own\n");
  });

  it("pushes a tick as the exact text, and a new day as a new file", async () => {
    const { remote, local, run } = setup({}, [plannerDomain]);
    await remote.put("planner/days/2026-12-13.md", NOTE);
    await run();
    const ticked = NOTE.replace("- [ ] Boodschappen", "- [x] Boodschappen");
    local.set("plannerDays", { date: "2026-12-13", text: ticked });
    local.set("plannerDays", { date: "2026-12-14", text: "# Mon\n" });
    await run();
    expect(remote.files["planner/days/2026-12-13.md"].text).toBe(ticked);
    expect(remote.files["planner/days/2026-12-14.md"].text).toBe("# Mon\n");
    // Claude rewrites tomorrow: pulled; nothing to push back.
    const commits = remote.commits.length;
    await remote.put("planner/days/2026-12-14.md", "# Mon 14 Dec\n\n- [ ] call\n");
    await run();
    expect(local.get("plannerDays", "2026-12-14").text).toBe("# Mon 14 Dec\n\n- [ ] call\n");
    expect(remote.commits.length).toBe(commits);
  });

  it("names day files after the date", () => {
    expect(plannerDomain.pathFor("plannerDays", { date: "2026-12-13" })).toBe("planner/days/2026-12-13.md");
    expect(plannerDomain.storeForPath("planner/days/2026-12-13.json")).toBe(null);
    expect(plannerDomain.recordLabel("plannerDays", "2026-12-13")).toBe("plan sun 13");
  });
});
