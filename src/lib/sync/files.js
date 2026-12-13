// How the app's IndexedDB stores map onto JSON files in the GitLab data
// project — see ARCHITECTURE.md §6.2 ("GitLab sync"). Each synced app is a
// *domain* with its own top-level folder (hours/, tasks/, ledger/). Every
// data file is an object keyed by the record's own key, so a file is a set
// of records and the merge can work per record (per day, per task, per
// account) rather than per file.

export const ROOT_README_PATH = "README.md";

// Builds a domain from its store specs:
//   { key, file: "codes.json" }                         -> <dir>/codes.json, keyed by `key`
//   { key, folder: "worklog", part: (r) => "2026-12",   -> <dir>/worklog/2026-12.json, keyed by `key`
//     partPattern: "\\d{4}-\\d{2}" }
//   { key, folder: "days", single: true,                -> <dir>/days/2026/2026-12-11.json, the record
//     part: (r) => "2026/2026-12-11", partPattern }        itself; the key is the file name
//   { key, folder: "days", single: true, text: "md",    -> <dir>/days/2026-12-13.md: plain text, the
//     part, partPattern }                                  record { [key]: name, text } (Planner)
// plus the domain's own hooks (see domains.js for the full shape). Files of
// `single` stores hold one record so Claude can write one day or one booking
// without rewriting a whole month; the engine still sees { key: record }.
export function defineDomain({ dir, stores, rank = {}, ...rest }) {
  const fixed = {};
  const folders = [];
  for (const [name, spec] of Object.entries(stores)) {
    if (spec.file) fixed[`${dir}/${spec.file}`] = name;
    else folders.push([new RegExp(`^${dir}/${spec.folder}/${spec.partPattern}\\.${spec.text || "json"}$`), name]);
  }
  const pathFor = (name, r) => {
    const spec = stores[name];
    return spec.file ? `${dir}/${spec.file}` : `${dir}/${spec.folder}/${spec.part(r)}.${spec.text || "json"}`;
  };
  const storeForPath = (path) => {
    if (fixed[path]) return fixed[path];
    for (const [re, name] of folders) if (re.test(path)) return name;
    return null;
  };
  const isSingle = (path) => !!stores[storeForPath(path)]?.single;
  const keyOfSingle = (path) => path.slice(path.lastIndexOf("/") + 1).replace(/\.[a-z]+$/, "");
  const decode = (path, obj) => (isSingle(path) ? { [keyOfSingle(path)]: obj } : obj);
  const encode = (path, records) => (isSingle(path) ? Object.values(records)[0] : records);
  // A text store's file is the record's `text`, as is (one record per file).
  const textSpec = (path) => {
    const spec = stores[storeForPath(path)];
    return spec?.text ? spec : null;
  };
  return {
    dir,
    stores,
    storeNames: Object.keys(stores),
    readmePath: `${dir}/README.md`,
    summaryPath: `${dir}/summary.json`,
    pathFor,
    // Which store a data file belongs to, or null for anything else in the
    // folder (README, summary, Claude's own scratch files...).
    storeForPath,
    isSingle,
    // File content <-> { key: record }.
    decode,
    encode,
    // File text <-> { key: record }, for JSON and text stores alike.
    readFile(path, text) {
      const spec = textSpec(path);
      if (!spec) return decode(path, parseFile(text, path));
      const key = keyOfSingle(path);
      return { [key]: { [spec.key]: key, text } };
    },
    writeFile(path, records) {
      return textSpec(path) ? String(Object.values(records)[0].text) : serializeFile(encode(path, records));
    },
    // Processing order: a store another store is validated against goes first.
    rank: (name) => rank[name] ?? 1,
    // { storeName: [records] } -> { path: { key: record } }
    recordsToFiles(localStores) {
      const files = {};
      for (const name of Object.keys(stores)) {
        const { key } = stores[name];
        for (const r of localStores[name] || []) {
          if (!r || r[key] == null) continue;
          (files[pathFor(name, r)] ||= {})[r[key]] = r;
        }
      }
      return files;
    },
    ...rest,
  };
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

// Shared record checks for the validators.
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function keyedObject(r, key, field) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return "not an object";
  if (String(r[field]) !== key) return `${field} "${r[field]}" doesn't match its key ${key}`;
  return null;
}
