// Command-line entry of the Hours calculator. scripts/build-cli.mjs bundles
// this into the data project's hours/tools/hours.mjs (see its README there).
import fs from "node:fs";
import path from "node:path";
import { makeContext, weekReport, formatWeek, dayReport, formatDay, suggestBooking, formatSuggestion, book, formatBook, formatBankNow, formatCodes, bankBefore } from "./core.js";

const USAGE = `Hours calculator — run from a folder holding a copy of the data project's hours/ files.

  node hours.mjs week [date]             the week holding date (default: this week)
  node hours.mjs day [date]              one day: segments, paid, logged (default: today)
  node hours.mjs suggest [date] [--gap proportional|<codeId>]
                                         a booking suggestion plus an editable draft
  node hours.mjs book <draft.json> [--rebook] [--write]
                                         check a draft; prints the booking file to write
                                         (--write also saves it in the data folder)
  node hours.mjs bank                    the bank per code after the last booked week
  node hours.mjs codes                   booking codes, ids and their labels

Options: --data <folder> (default: ./hours if it exists, else .), --json,
         --today YYYY-MM-DD and --now HH:MM (default: the clock in Europe/Amsterdam).`;

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json" || a === "--rebook" || a === "--write" || a === "--help" || a === "-h") opts[a.replace(/^-+/, "")] = true;
    else if (a.startsWith("--")) {
      const [k, v] = a.includes("=") ? a.slice(2).split(/=(.*)/s) : [a.slice(2), argv[++i]];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opts[k] = v;
    } else opts._.push(a);
  }
  return opts;
}

// ---------- reading the data folder ----------

const readJSON = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file}: ${e.message}`);
  }
};
const records = (obj) => (Array.isArray(obj) ? obj : obj && typeof obj === "object" ? Object.values(obj) : []);
const jsonFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".json")).map((f) => path.join(dir, f));
};

export function loadData(dir) {
  const file = (n) => path.join(dir, n);
  const opt = (n) => (fs.existsSync(file(n)) ? readJSON(file(n)) : null);
  const settingsFile = opt("settings.json");
  // One record per file (days/2026/2026-12-07.json), or the older keyed
  // files (worklog/2026-12.json, bookings.json) — both are read.
  const single = (sub, key) => jsonFiles(file(sub)).map((f) => ({ f, r: readJSON(f) })).map(({ f, r }) => (r && r[key] ? r : { ...r, [key]: path.basename(f, ".json") }));
  const byKey = (list, key) => Object.values(Object.fromEntries(list.map((r) => [r[key], r])));
  const days = byKey([...jsonFiles(file("worklog")).flatMap((f) => records(readJSON(f))), ...single("days", "date")], "date");
  const bookings = byKey([...records(opt("bookings.json")), ...single("bookings", "weekStart")], "weekStart");
  const codes = records(opt("codes.json"));
  if (!codes.length) throw new Error(`no codes.json in ${path.resolve(dir)} — run from (or pass --data) a copy of the data project's hours/ folder`);
  return {
    codes,
    projects: records(opt("projects.json")),
    settings: settingsFile ? (settingsFile.id ? settingsFile : records(settingsFile)[0] || null) : null,
    days,
    bookings,
  };
}

// ---------- the clock ----------

export function clockIn(timeZone, date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return { todayISO: `${parts.year}-${parts.month}-${parts.day}`, nowMin: Number(parts.hour) * 60 + Number(parts.minute) };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dateArg = (v, fallback) => {
  if (v == null) return fallback;
  if (!ISO.test(v)) throw new Error(`"${v}" isn't a date (YYYY-MM-DD)`);
  return v;
};

// ---------- main ----------

export function run(argv, { out = (s) => process.stdout.write(s + "\n"), now = new Date() } = {}) {
  const opts = parseArgs(argv);
  const [cmd, arg] = opts._;
  if (!cmd || opts.help || opts.h) {
    out(USAGE);
    return 0;
  }
  const dir = opts.data || (fs.existsSync("hours/codes.json") ? "hours" : ".");
  const data = loadData(dir);
  const clock = clockIn(opts.tz || data.settings?.timeZone || "Europe/Amsterdam", now);
  if (opts.today) clock.todayISO = dateArg(opts.today);
  if (opts.now) {
    if (!/^\d{2}:\d{2}$/.test(opts.now)) throw new Error("--now must be HH:MM");
    clock.nowMin = Number(opts.now.slice(0, 2)) * 60 + Number(opts.now.slice(3));
  }
  const ctx = makeContext(data, clock);
  const json = (v) => out(JSON.stringify(v, (k, x) => (k === "summary" ? undefined : x), 2));

  switch (cmd) {
    case "week": {
      const r = weekReport(ctx, dateArg(arg, ctx.todayISO), opts.gap);
      opts.json ? json(r) : out(formatWeek(r, ctx));
      return 0;
    }
    case "day": {
      const r = dayReport(ctx, dateArg(arg, ctx.todayISO));
      opts.json ? json(r) : out(formatDay(r, ctx));
      return r.error ? 1 : 0;
    }
    case "suggest": {
      const r = suggestBooking(ctx, dateArg(arg, ctx.todayISO), opts.gap);
      opts.json ? json(r) : out(formatSuggestion(r, ctx));
      return 0;
    }
    case "book": {
      if (!arg) throw new Error("book needs the draft file: node hours.mjs book draft.json");
      const draft = readJSON(arg === "-" ? 0 : arg);
      const res = book(ctx, draft, { now: now.getTime(), rebook: !!opts.rebook });
      opts.json ? json({ ok: !res.errors.length, errors: res.errors, path: res.path, booking: res.booking }) : out(formatBook(res, ctx));
      if (res.errors.length) return 1;
      if (opts.write) {
        const file = path.join(dir, res.path.replace(/^hours\//, ""));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, res.content);
        if (!opts.json) out(`saved ${file}`);
      }
      return 0;
    }
    case "bank": {
      opts.json ? json(bankBefore(ctx, "9999-12-31")) : out(formatBankNow(ctx));
      return 0;
    }
    case "codes": {
      opts.json ? json(data.codes) : out(formatCodes(ctx));
      return 0;
    }
    default:
      throw new Error(`unknown command "${cmd}"\n\n${USAGE}`);
  }
}

export function cli() {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exitCode = 2;
  }
}
