// How Hours' IndexedDB stores map onto JSON files in the GitLab data project
// — see ARCHITECTURE.md §6.2 ("Hours sync"). Every file is an object keyed by
// the record's own key, so a file is a set of records and the merge can work
// per record (per day, per booking, per code) rather than per file.

export const DATA_DIR = "hours";
export const README_PATH = `${DATA_DIR}/README.md`;
export const SUMMARY_PATH = `${DATA_DIR}/summary.json`;

// Store name -> where its records go. `pathFor` picks the file for one record.
export const STORES = {
  projects: { key: "id", pathFor: () => `${DATA_DIR}/projects.json` },
  bookingcodes: { key: "id", pathFor: () => `${DATA_DIR}/codes.json` },
  bookings: { key: "weekStart", pathFor: () => `${DATA_DIR}/bookings.json` },
  hoursSettings: { key: "id", pathFor: () => `${DATA_DIR}/settings.json` },
  // One file per month keeps files small, and a day's edit only touches its month.
  worklog: { key: "date", pathFor: (r) => `${DATA_DIR}/worklog/${String(r.date).slice(0, 7)}.json` },
};

export const STORE_NAMES = Object.keys(STORES);

const MONTH_FILE = new RegExp(`^${DATA_DIR}/worklog/\\d{4}-\\d{2}\\.json$`);
const FIXED_FILES = Object.fromEntries(
  STORE_NAMES.filter((s) => s !== "worklog").map((s) => [STORES[s].pathFor({}), s])
);

// Which store a data file belongs to, or null for anything else in the
// project (README, summary, Claude's own scratch files...).
export function storeForPath(path) {
  if (FIXED_FILES[path]) return FIXED_FILES[path];
  if (MONTH_FILE.test(path)) return "worklog";
  return null;
}

// { storeName: [records] } -> { path: { key: record } }
export function recordsToFiles(stores) {
  const files = {};
  for (const name of STORE_NAMES) {
    const { key, pathFor } = STORES[name];
    for (const r of stores[name] || []) {
      if (!r || r[key] == null) continue;
      const path = pathFor(r);
      (files[path] ||= {})[r[key]] = r;
    }
  }
  return files;
}

// Deterministic JSON: object keys sorted at every level, so the same data
// always produces the same bytes (stable diffs, stable blob ids), whatever
// order the app or Claude wrote the fields in.
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) if (value[k] !== undefined) out[k] = canonicalize(value[k]);
    return out;
  }
  return value;
}

export function sameRecord(a, b) {
  return JSON.stringify(canonicalize(a ?? null)) === JSON.stringify(canonicalize(b ?? null));
}

export function serializeFile(obj) {
  return JSON.stringify(canonicalize(obj), null, 2) + "\n";
}

export function parseFile(text, path) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    throw new Error(`${path}: not valid JSON (${e.message})`);
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error(`${path}: expected an object keyed by id`);
  return obj;
}
