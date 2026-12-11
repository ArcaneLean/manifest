// One sync round between this device's Hours stores and the GitLab data
// project — see ARCHITECTURE.md §6.2 ("Hours sync"). Pure orchestration over
// two injected adapters, so it's testable without IndexedDB or a network:
//
//   remote: createGitLabClient(...)   (getProject, listTree, getFile, commit)
//   local:  { readStores, readState, apply, writeState }  (see local.js)
//
// The order matters: the commit goes first (it can fail on a race, and then
// nothing local has changed yet), then remote changes are applied locally,
// then the new base is saved. A local edit made while a round runs is never
// overwritten: `apply` skips any record that no longer matches what was read,
// and the next round pushes it.
import { DATA_DIR, README_PATH, SUMMARY_PATH, STORES, STORE_NAMES, storeForPath, recordsToFiles, serializeFile, parseFile, sameRecord } from "./layout.js";
import { mergeFile } from "./merge.js";
import { validatorFor } from "./validate.js";
import { gitBlobId, SyncError } from "./gitlab.js";

const MAX_ATTEMPTS = 3;

// Codes first, so days are validated against the codes this round ends with.
function pathOrder(a, b) {
  const rank = (p) => (storeForPath(p) === "bookingcodes" ? 0 : storeForPath(p) === "worklog" ? 2 : 1);
  return rank(a) - rank(b) || a.localeCompare(b);
}

function commitMessage(paths) {
  const names = paths.map((p) => p.replace(`${DATA_DIR}/`, "").replace(/\.json$/, ""));
  return `manifest app: sync ${names.join(", ")}`;
}

async function syncOnce({ remote, local, readme, buildSummary, todayISO, force }) {
  const { defaultBranch } = await remote.getProject();
  const tree = await remote.listTree(DATA_DIR, defaultBranch);
  const inTree = Object.fromEntries(tree.map((t) => [t.path, t]));
  const state = await local.readState();
  const stored = state.files || {};
  // Safety net: "the repo wins" would turn an emptied or renamed data
  // folder into deleting every local record. Refuse instead.
  const hadData = Object.entries(stored).some(([p, s]) => storeForPath(p) && Object.keys(s.base || {}).length);
  if (hadData && !tree.some((t) => storeForPath(t.path))) {
    throw new SyncError("missing", `no Hours data in ${DATA_DIR}/ on the project any more — sync stopped so nothing is deleted here. Disconnect and connect again to upload this device's Hours.`);
  }
  const localStores = await local.readStores();
  const localFiles = recordsToFiles(localStores);

  const dataPaths = [
    ...new Set([
      ...Object.keys(localFiles),
      ...Object.keys(stored).filter(storeForPath),
      ...tree.map((t) => t.path).filter(storeForPath),
    ]),
  ].sort(pathOrder);

  // What's in the project now: the stored base when the blob is unchanged,
  // otherwise fetched. Missing = empty (never created, or deleted there).
  const fetchFile = async (path) => {
    const t = inTree[path];
    if (!t) return { obj: {}, meta: null };
    const s = stored[path];
    if (!force && s && s.blobId && s.blobId === t.blobId) return { obj: s.base, meta: s };
    const f = await remote.getFile(path, defaultBranch);
    return { text: f.text, meta: { blobId: f.blobId, lastCommitId: f.lastCommitId } };
  };

  const changes = [];
  const actions = [];
  const conflicts = [];
  const invalid = [];
  const next = {};
  const merged = Object.fromEntries(STORE_NAMES.map((n) => [n, []]));
  let codeIds = new Set();

  for (const path of dataPaths) {
    const store = storeForPath(path);
    const got = await fetchFile(path);
    let remoteObj = got.obj;
    if (got.text !== undefined) {
      try {
        remoteObj = parseFile(got.text, path);
      } catch (e) {
        // A broken file is left alone entirely: not pulled, not pushed over.
        invalid.push({ path, key: null, error: e.message });
        if (stored[path]) next[path] = { ...stored[path], blobId: null };
        merged[store].push(...Object.values(localFiles[path] || {}));
        continue;
      }
    }
    if (store === "worklog" && codeIds.size === 0) codeIds = new Set(merged.bookingcodes.map((c) => c.id));
    const validate = validatorFor(store, codeIds);
    const localObj = localFiles[path] || {};
    const r = mergeFile({ base: stored[path]?.base || {}, local: localObj, remote: remoteObj, validate });

    for (const c of r.toLocal) changes.push({ store, key: c.key, value: c.value, expected: localObj[c.key] });
    for (const c of r.conflicts) conflicts.push({ store, path, ...c });
    for (const v of r.invalid) invalid.push({ path, ...v });

    const exists = !!inTree[path];
    let written = null;
    if ((exists || Object.keys(r.nextRemote).length) && !sameRecord(r.nextRemote, remoteObj)) {
      written = serializeFile(r.nextRemote);
      actions.push({ action: exists ? "update" : "create", path, content: written, lastCommitId: got.meta?.lastCommitId });
    }
    next[path] = {
      written,
      // Invalid records live only in the project, not in the base: forget the
      // blob id so the file is fetched (and the problem reported) again.
      blobId: r.invalid.length ? null : got.meta?.blobId || null,
      lastCommitId: got.meta?.lastCommitId || null,
      base: r.nextBase,
    };
    // Local records that were invalid on the remote side stay as they are.
    const mergedObj = { ...r.nextBase };
    for (const v of r.invalid) if (localObj[v.key] !== undefined) mergedObj[v.key] = localObj[v.key];
    merged[store].push(...Object.values(mergedObj));
  }

  // Derived files the app owns: summary (when the numbers changed) and the
  // README for Claude (when it differs from this build's copy).
  if (buildSummary) {
    const summary = buildSummary(merged, todayISO);
    const t = inTree[SUMMARY_PATH];
    let current = stored[SUMMARY_PATH];
    if (t && (force || !current || current.blobId !== t.blobId)) {
      const f = await remote.getFile(SUMMARY_PATH, defaultBranch);
      let base = null;
      try {
        base = JSON.parse(f.text);
      } catch {}
      current = { blobId: f.blobId, lastCommitId: f.lastCommitId, base };
    }
    if (!t) current = null;
    if (!current || !sameRecord(current.base, summary)) {
      const written = serializeFile(summary);
      actions.push({ action: t ? "update" : "create", path: SUMMARY_PATH, content: written, lastCommitId: current?.lastCommitId });
      next[SUMMARY_PATH] = { written, base: summary, lastCommitId: current?.lastCommitId || null, blobId: null };
    } else next[SUMMARY_PATH] = current;
  }
  if (readme) {
    const t = inTree[README_PATH];
    if (!t || t.blobId !== (await gitBlobId(readme))) actions.push({ action: t ? "update" : "create", path: README_PATH, content: readme });
  }

  let commitId = null;
  if (actions.length) ({ commitId } = await remote.commit(defaultBranch, commitMessage(actions.map((a) => a.path)), actions));

  const { skipped = 0 } = (changes.length ? await local.apply(changes) : null) || {};

  const files = {};
  for (const [path, n] of Object.entries(next)) {
    files[path] = n.written
      ? { blobId: await gitBlobId(n.written), lastCommitId: commitId, base: n.base }
      : { blobId: n.blobId, lastCommitId: n.lastCommitId, base: n.base };
  }
  await local.writeState({ files });

  return {
    pushed: actions.filter((a) => storeForPath(a.path)).map((a) => a.path),
    pulled: changes.length - skipped,
    skipped,
    conflicts,
    invalid,
  };
}

// Runs a round, starting over (re-reading everything) when the project
// changed underneath it.
export async function syncHours(opts) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await syncOnce({ ...opts, force: attempt > 1 });
    } catch (e) {
      if (e.kind !== "conflict" || attempt >= MAX_ATTEMPTS) throw e;
    }
  }
}

export { STORES };
