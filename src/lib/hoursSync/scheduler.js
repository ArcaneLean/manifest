// When Hours syncs, and the status the UI shows — see ARCHITECTURE.md §6.2
// ("Hours sync"). Syncs on start, on returning to the app, on coming back
// online, a few seconds after any local Hours edit, every few minutes while
// visible, and on "sync now". One round at a time; a request during a round
// runs another one after it.
//
// The token lives in localStorage, never IndexedDB, so it can't end up in a
// backup export. PR previews never sync: they'd write to the real data.
import { IS_PREVIEW, storageKey } from "../channel.js";
import { toISO } from "../dateUtils.js";
import { createGitLabClient } from "./gitlab.js";
import { syncHours } from "./engine.js";
import { buildSummary } from "./summary.js";
import { idbLocal, readConflicts, writeConflicts, clearSyncState, restoreRecord } from "./local.js";
import { on, emit } from "./events.js";
import README from "./dataReadme.md?raw";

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

export function getSyncConfig() {
  const c = readJSON(CONFIG_KEY, null);
  return c && c.project && c.token ? c : null;
}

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
    const result = await syncHours({
      remote: createGitLabClient(config),
      local: idbLocal,
      readme: README,
      buildSummary,
      todayISO: toISO(new Date()),
    });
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
export function startHoursSync() {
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
// device's Hours (records only here), downloads the project's (records only
// there), and lets the project win where both have the same record.
export async function connectSync({ project, token }) {
  const config = { project: project.trim().replace(/^https?:\/\/gitlab\.com\//, "").replace(/\/+$/, ""), token: token.trim() };
  if (running) await running;
  await clearSyncState();
  writeJSON(CONFIG_KEY, config);
  setStatus({ state: "idle", error: null, conflicts: [], lastResult: null });
  return requestSync();
}

// Stops syncing. Local Hours data stays as it is.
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
