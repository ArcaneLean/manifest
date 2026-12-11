// When the GitLab sync runs, and the status the UI shows — see
// ARCHITECTURE.md §6.2 ("GitLab sync"). Syncs on start, on returning to the
// app, on coming back online, a few seconds after any local edit of synced
// data, every few minutes while visible, and on "sync now". One round at a
// time; a request during a round runs another one after it. Each round
// covers every domain (Hours, Task manager, Ledger) switched on.
//
// The token lives in localStorage, never IndexedDB, so it can't end up in a
// backup export. PR previews never sync: they'd write to the real data.
// (The storage keys still say "hours": they date from when only Hours synced.)
import { IS_PREVIEW, storageKey } from "../channel.js";
import { toISO } from "../dateUtils.js";
import { createGitLabClient } from "./gitlab.js";
import { syncAll } from "./engine.js";
import { DOMAINS, DOMAIN_IDS, ROOT_README, domainById } from "./domains.js";
import { idbLocal, readConflicts, writeConflicts, clearSyncState, forgetDomainState, restoreRecord } from "./local.js";
import { on, emit } from "./events.js";
import { ensureAllAnchors } from "../templateAnchors.js";

const CONFIG_KEY = storageKey("manifest.hours.sync");
const LAST_KEY = storageKey("manifest.hours.sync.last");
const DIRTY_KEY = storageKey("manifest.hours.sync.dirty");
const EDIT_DELAY_MS = 3000;
const INTERVAL_MS = 5 * 60 * 1000;
const MAX_CONFLICTS = 30;

export const SYNC_AVAILABLE = !IS_PREVIEW;

function readJSON(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
const writeJSON = (key, v) => {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

// { project, token, domains: [ids switched on] }. A config from before the
// switches existed has every domain on.
export function getSyncConfig() {
  const c = readJSON(CONFIG_KEY, null);
  if (!c || !c.project || !c.token) return null;
  return { ...c, domains: Array.isArray(c.domains) ? c.domains.filter((id) => DOMAIN_IDS.includes(id)) : DOMAIN_IDS };
}

const enabledDomains = (config) => DOMAINS.filter((d) => config.domains.includes(d.id));

let status = {
  state: "off", // off | idle | syncing | offline | error
  lastSyncAt: readJSON(LAST_KEY, null),
  dirty: readJSON(DIRTY_KEY, false),
  error: null,
  lastResult: null,
  conflicts: [],
};

function setStatus(patch) {
  status = { ...status, ...patch };
  emit("status", status);
}

export const getSyncStatus = () => status;
export const onSyncStatus = (fn) => on("status", fn);

let running = null;
let again = false;
let editTimer = null;
let editsDuringRound = false;

async function round() {
  const config = getSyncConfig();
  if (!config || !SYNC_AVAILABLE) return setStatus({ state: "off" });
  setStatus({ state: "syncing" });
  editsDuringRound = false;
  try {
    const result = await syncAll({
      remote: createGitLabClient(config),
      local: idbLocal,
      domains: enabledDomains(config),
      rootReadme: ROOT_README,
      todayISO: toISO(new Date()),
    });
    // A recurring task completed elsewhere (Claude, another device) gets its
    // next occurrence here, as completing it in the app would have.
    if (result.pulledStores.some((s) => s === "tasks" || s === "templates")) await ensureAllAnchors();
    let conflicts = await readConflicts();
    if (result.conflicts.length) {
      const at = Date.now();
      conflicts = [...result.conflicts.map((c) => ({ ...c, id: `${at}:${c.store}:${c.key}`, at })), ...conflicts].slice(0, MAX_CONFLICTS);
      await writeConflicts(conflicts);
    }
    const dirty = editsDuringRound || result.skipped > 0;
    writeJSON(LAST_KEY, Date.now());
    writeJSON(DIRTY_KEY, dirty);
    setStatus({ state: "idle", lastSyncAt: Date.now(), dirty, error: null, lastResult: result, conflicts });
    if (dirty) again = true;
  } catch (e) {
    setStatus({ state: e.kind === "offline" ? "offline" : "error", error: e.message || String(e) });
  }
}

export function requestSync() {
  if (!getSyncConfig() || !SYNC_AVAILABLE) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await round();
    } while (again && status.state === "idle");
    running = null;
  })();
  return running;
}

let started = false;

// Wires the triggers up once, at app start.
export function startSync() {
  if (started || !SYNC_AVAILABLE) return;
  started = true;
  readConflicts()
    .then((conflicts) => setStatus({ conflicts, state: getSyncConfig() ? "idle" : "off" }))
    .catch(() => {});
  on("local-change", () => {
    if (!getSyncConfig()) return;
    editsDuringRound = true;
    writeJSON(DIRTY_KEY, true);
    setStatus({ dirty: true });
    clearTimeout(editTimer);
    editTimer = setTimeout(requestSync, EDIT_DELAY_MS);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") requestSync();
  });
  window.addEventListener("online", () => requestSync());
  setInterval(() => {
    if (document.visibilityState === "visible") requestSync();
  }, INTERVAL_MS);
  requestSync();
}

// Connecting starts from a clean sync state: the first round uploads this
// device's data (records only here), downloads the project's (records only
// there), and lets the project win where both have the same record.
export async function connectSync({ project, token, domains = getSyncConfig()?.domains || DOMAIN_IDS }) {
  const config = { project: project.trim().replace(/^https?:\/\/gitlab\.com\//, "").replace(/\/+$/, ""), token: token.trim(), domains };
  if (running) await running;
  await clearSyncState();
  writeJSON(CONFIG_KEY, config);
  setStatus({ state: "idle", error: null, conflicts: [], lastResult: null });
  return requestSync();
}

// Switches one domain's sync on or off. Off forgets its sync state (and its
// conflicts), so switching it on again works like a first connect for it:
// records only here go up, records only there come down, the project wins
// where both have one. Neither touches the data on either side.
export async function setDomainEnabled(id, enabled) {
  const config = getSyncConfig();
  const domain = domainById(id);
  if (!config || !domain) return;
  if (running) await running;
  const domains = DOMAIN_IDS.filter((d) => (d === id ? enabled : config.domains.includes(d)));
  await forgetDomainState(domain.dir);
  const conflicts = status.conflicts.filter((c) => (c.domain || "hours") !== id);
  await writeConflicts(conflicts);
  writeJSON(CONFIG_KEY, { ...config, domains });
  setStatus({ conflicts, lastResult: null });
  return requestSync();
}

// Stops syncing. Local data stays as it is.
export async function disconnectSync() {
  if (running) await running;
  writeJSON(CONFIG_KEY, null);
  writeJSON(LAST_KEY, null);
  writeJSON(DIRTY_KEY, false);
  await clearSyncState();
  setStatus({ state: "off", lastSyncAt: null, dirty: false, error: null, conflicts: [], lastResult: null });
}

export async function resolveConflict(id, useMine) {
  const conflicts = status.conflicts.filter((c) => c.id !== id);
  const item = status.conflicts.find((c) => c.id === id);
  await writeConflicts(conflicts);
  setStatus({ conflicts });
  if (useMine && item) {
    await restoreRecord(item.store, item.local);
    emit("local-change");
  }
}
