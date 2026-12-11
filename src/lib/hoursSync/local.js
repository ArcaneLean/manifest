// IndexedDB side of Hours sync: reads the Hours stores, applies records
// pulled from the project, and keeps the sync state (each file's last-synced
// content, blob id and last commit) in the `hoursSync` store.
import { getDB } from "../db.js";
import { STORE_NAMES } from "./layout.js";
import { sameRecord } from "./layout.js";
import { emit } from "./events.js";

const STATE_ID = "state";
const CONFLICTS_ID = "conflicts";

export const idbLocal = {
  async readStores() {
    const db = await getDB();
    const tx = db.transaction(STORE_NAMES, "readonly");
    const out = {};
    await Promise.all(STORE_NAMES.map(async (n) => (out[n] = await tx.objectStore(n).getAll())));
    await tx.done;
    return out;
  },

  async readState() {
    const db = await getDB();
    return (await db.get("hoursSync", STATE_ID)) || { files: {} };
  },

  async writeState(state) {
    const db = await getDB();
    await db.put("hoursSync", { ...state, id: STATE_ID });
  },

  // Writes pulled records, skipping any that changed locally since they were
  // read (that edit wins this round and is pushed on the next one).
  async apply(changes) {
    const db = await getDB();
    const tx = db.transaction([...new Set(changes.map((c) => c.store))], "readwrite");
    let skipped = 0;
    for (const c of changes) {
      const os = tx.objectStore(c.store);
      const current = await os.get(c.key);
      if (!sameRecord(current, c.expected)) {
        skipped++;
        continue;
      }
      if (c.value === undefined) await os.delete(c.key);
      else await os.put(c.value);
    }
    await tx.done;
    if (changes.length > skipped) emit("data-changed");
    return { skipped };
  },
};

export async function readConflicts() {
  const db = await getDB();
  return (await db.get("hoursSync", CONFLICTS_ID))?.items || [];
}

export async function writeConflicts(items) {
  const db = await getDB();
  await db.put("hoursSync", { id: CONFLICTS_ID, items });
}

export async function clearSyncState() {
  const db = await getDB();
  await db.clear("hoursSync");
}

// Puts a record back as this device had it ("use mine" on a conflict). A
// plain local write: the next sync pushes it.
export async function restoreRecord(store, value) {
  const db = await getDB();
  await db.put(store, value);
  emit("data-changed");
}
