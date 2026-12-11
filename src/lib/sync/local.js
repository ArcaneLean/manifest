// IndexedDB side of the GitLab sync: reads the synced stores, applies
// records pulled from the project, and keeps the sync state (each file's
// last-synced content, blob id and last commit) in the `hoursSync` store —
// named from when only Hours synced; it now holds every domain's files.
import { getDB } from "../db.js";
import { sameRecord } from "./files.js";
import { emitDataChanged } from "./events.js";

const STATE_ID = "state";
const CONFLICTS_ID = "conflicts";

export const idbLocal = {
  async readStores(names) {
    const db = await getDB();
    const tx = db.transaction(names, "readonly");
    const out = {};
    await Promise.all(names.map(async (n) => (out[n] = await tx.objectStore(n).getAll())));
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
    const applied = new Set();
    for (const c of changes) {
      const os = tx.objectStore(c.store);
      const current = await os.get(c.key);
      if (!sameRecord(current, c.expected)) {
        skipped++;
        continue;
      }
      if (c.value === undefined) await os.delete(c.key);
      else await os.put(c.value);
      applied.add(c.store);
    }
    await tx.done;
    if (applied.size) emitDataChanged([...applied]);
    return { skipped, stores: [...applied] };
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

// Forgets one domain's files (switching it off), so switching it on again
// starts like a first connect for that domain.
export async function forgetDomainState(dir) {
  const db = await getDB();
  const state = (await db.get("hoursSync", STATE_ID)) || { files: {} };
  const files = Object.fromEntries(Object.entries(state.files || {}).filter(([p]) => !p.startsWith(`${dir}/`)));
  await db.put("hoursSync", { ...state, files, id: STATE_ID });
}

// Puts a record back as this device had it ("use mine" on a conflict). A
// plain local write: the next sync pushes it.
export async function restoreRecord(store, value) {
  const db = await getDB();
  await db.put(store, value);
  emitDataChanged([store]);
}
