// In-memory stand-ins for the GitLab project and the IndexedDB side, for
// the sync tests. Not imported by the app.
import { gitBlobId, SyncError } from "./gitlab.js";
import { sameRecord } from "./files.js";
import { DOMAINS } from "./domains.js";

export function fakeRemote(initial = {}) {
  let n = 0;
  const files = {}; // path -> { text, blobId, lastCommitId }
  const commits = [];
  const ready = (async () => {
    for (const [path, text] of Object.entries(initial)) files[path] = { text, blobId: await gitBlobId(text), lastCommitId: "c0" };
  })();
  const remote = {
    files,
    commits,
    calls: { getFile: 0 },
    // Edits the project directly, like Claude committing.
    async put(path, text) {
      await ready;
      const id = `c${++n}`;
      files[path] = { text, blobId: await gitBlobId(text), lastCommitId: id };
    },
    async getProject() {
      await ready;
      return { defaultBranch: "main" };
    },
    async listTree(dir) {
      await ready;
      return Object.entries(files)
        .filter(([p]) => !dir || p.startsWith(`${dir}/`))
        .map(([path, f]) => ({ path, blobId: f.blobId }));
    },
    async getFile(path) {
      remote.calls.getFile++;
      const f = files[path];
      return { text: f.text, blobId: f.blobId, lastCommitId: f.lastCommitId };
    },
    beforeCommit: null,
    async commit(branch, message, actions) {
      if (remote.beforeCommit) {
        const hook = remote.beforeCommit;
        remote.beforeCommit = null;
        await hook();
      }
      for (const a of actions) {
        const f = files[a.path];
        if (a.action === "create" && f) throw new SyncError("conflict", "exists");
        if ((a.action === "update" || a.action === "delete") && (!f || (a.lastCommitId && a.lastCommitId !== f.lastCommitId))) throw new SyncError("conflict", "stale");
      }
      const id = `c${++n}`;
      for (const a of actions) {
        if (a.action === "delete") delete files[a.path];
        else files[a.path] = { text: a.content, blobId: await gitBlobId(a.content), lastCommitId: id };
      }
      commits.push({ message, paths: actions.map((a) => a.path) });
      return { commitId: id };
    },
    json(path) {
      return files[path] ? JSON.parse(files[path].text) : undefined;
    },
  };
  return remote;
}

// Every synced store, empty unless given.
export function fakeLocal(stores = {}) {
  const keyOf = Object.fromEntries(DOMAINS.flatMap((d) => d.storeNames.map((n) => [n, d.stores[n].key])));
  const data = { ...Object.fromEntries(Object.keys(keyOf).map((n) => [n, []])), ...stores };
  let state = { files: {} };
  const local = {
    data,
    beforeApply: null,
    async readStores(names) {
      return JSON.parse(JSON.stringify(Object.fromEntries(names.map((n) => [n, data[n]]))));
    },
    async readState() {
      return JSON.parse(JSON.stringify(state));
    },
    async writeState(s) {
      state = JSON.parse(JSON.stringify(s));
    },
    async apply(changes) {
      if (local.beforeApply) {
        local.beforeApply();
        local.beforeApply = null;
      }
      let skipped = 0;
      const applied = new Set();
      for (const c of changes) {
        const k = keyOf[c.store];
        const list = data[c.store];
        const i = list.findIndex((r) => String(r[k]) === c.key);
        if (!sameRecord(i >= 0 ? list[i] : undefined, c.expected)) {
          skipped++;
          continue;
        }
        if (c.value === undefined) list.splice(i, 1);
        else if (i >= 0) list[i] = c.value;
        else list.push(c.value);
        applied.add(c.store);
      }
      return { skipped, stores: [...applied] };
    },
    get(store, key) {
      return data[store].find((r) => String(r[keyOf[store]]) === key);
    },
    set(store, record) {
      const k = keyOf[store];
      const list = data[store];
      const i = list.findIndex((r) => r[k] === record[k]);
      if (i >= 0) list[i] = record;
      else list.push(record);
    },
    remove(store, key) {
      const list = data[store];
      const i = list.findIndex((r) => String(r[keyOf[store]]) === key);
      if (i >= 0) list.splice(i, 1);
    },
  };
  return local;
}
