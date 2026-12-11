// One sync round between this device's stores and the GitLab data project —
// see ARCHITECTURE.md §6.2 ("GitLab sync"). Pure orchestration over two
// injected adapters, so it's testable without IndexedDB or a network:
//
//   remote: createGitLabClient(...)   (getProject, listTree, getFile, commit)
//   local:  { readStores, readState, apply, writeState }  (see local.js)
//
// A round covers every enabled domain (hours/, tasks/, ledger/ — see
// domains.js) and makes at most one commit for all of them.
//
// The order matters: the commit goes first (it can fail on a race, and then
// nothing local has changed yet), then remote changes are applied locally,
// then the new base is saved. A local edit made while a round runs is never
// overwritten: `apply` skips any record that no longer matches what was read,
// and the next round pushes it.
import { ROOT_README_PATH, serializeFile, parseFile, sameRecord } from "./files.js";
import { mergeFile } from "./merge.js";
import { gitBlobId, SyncError } from "./gitlab.js";

const MAX_ATTEMPTS = 3;

function commitMessage(paths) {
  return `manifest app: sync ${paths.map((p) => p.replace(/\.(json|md)$/, "")).join(", ")}`;
}

async function syncOnce({ remote, local, domains, rootReadme, todayISO, force }) {
  const { defaultBranch } = await remote.getProject();
  const tree = await remote.listTree("", defaultBranch);
  const inTree = Object.fromEntries(tree.map((t) => [t.path, t]));
  const state = await local.readState();
  const stored = state.files || {};

  // Safety net: "the repo wins" would turn an emptied or renamed data
  // folder into deleting every local record. Refuse instead.
  const isData = (d, p) => !!(d.storeForPath(p) || d.legacy?.storeForPath(p));
  for (const d of domains) {
    const hadData = Object.entries(stored).some(([p, s]) => isData(d, p) && Object.keys(s.base || {}).length);
    if (hadData && !tree.some((t) => isData(d, t.path))) {
      throw new SyncError(
        "missing",
        `no ${d.label} data in ${d.dir}/ on the project any more — sync stopped so nothing is deleted here. Switch ${d.label} off and on again on the sync screen to upload this device's copy.`
      );
    }
  }
  const localStores = await local.readStores(domains.flatMap((d) => d.storeNames));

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

  // A file only the app writes (summary, README): rewritten when its content
  // differs from what's there.
  const ownJSON = async (path, value) => {
    const t = inTree[path];
    let current = stored[path];
    if (t && (force || !current || current.blobId !== t.blobId)) {
      const f = await remote.getFile(path, defaultBranch);
      let base = null;
      try {
        base = JSON.parse(f.text);
      } catch {}
      current = { blobId: f.blobId, lastCommitId: f.lastCommitId, base };
    }
    if (!t) current = null;
    if (!current || !sameRecord(current.base, value)) {
      const written = serializeFile(value);
      actions.push({ action: t ? "update" : "create", path, content: written, lastCommitId: current?.lastCommitId });
      next[path] = { written, base: value, lastCommitId: current?.lastCommitId || null, blobId: null };
    } else next[path] = current;
  };
  const ownText = async (path, text) => {
    const t = inTree[path];
    if (!t || t.blobId !== (await gitBlobId(text))) actions.push({ action: t ? "update" : "create", path, content: text });
  };

  const migrateLegacy = async (d) => {
    const old = d.legacy;
    const paths = tree.map((t) => t.path).filter((p) => old.storeForPath(p) && !d.storeForPath(p));
    if (!paths.length) return;
    const oldLocal = old.recordsToFiles(localStores);
    // Old records refer to records of the domain's other stores (days to
    // codes): check them against this device's and the project's, since a
    // fresh device has none yet. The main pass below checks them again
    // against what the round ends with.
    const known = { ...localStores };
    for (const store of d.storeNames.filter((n) => !old.stores[n])) {
      const fromRemote = [];
      for (const p of tree.map((t) => t.path).filter((p) => d.storeForPath(p) === store)) {
        const got = await fetchFile(p);
        try {
          fromRemote.push(...Object.values(got.text !== undefined ? d.decode(p, parseFile(got.text, p)) : got.obj));
        } catch {
          // Reported by the main pass.
        }
      }
      known[store] = [...(localStores[store] || []), ...fromRemote];
    }
    let clean = true;
    const lastCommit = {};
    for (const path of paths.sort((a, b) => old.rank(old.storeForPath(a)) - old.rank(old.storeForPath(b)) || a.localeCompare(b))) {
      const store = old.storeForPath(path);
      const got = await fetchFile(path);
      lastCommit[path] = got.meta?.lastCommitId;
      let remoteObj = got.obj;
      if (got.text !== undefined) {
        try {
          remoteObj = parseFile(got.text, path);
        } catch (e) {
          invalid.push({ domain: d.id, path, key: null, error: `${e.message} — kept until fixed` });
          clean = false;
          continue;
        }
      }
      const localObj = oldLocal[path] || {};
      const r = mergeFile({ base: stored[path]?.base || {}, local: localObj, remote: remoteObj, validate: d.validatorFor(store, known) });
      for (const v of r.invalid) invalid.push({ domain: d.id, store, path, ...v, error: `${v.error} — old file kept until fixed` });
      if (r.invalid.length) clean = false;
      for (const c of r.conflicts) conflicts.push({ domain: d.id, store, path, ...c });
      const key = d.stores[store].key;
      for (const c of r.toLocal) {
        changes.push({ store, key: c.key, value: c.value, expected: localObj[c.key] });
        // The rest of the round sees the pulled version as this device's.
        const list = (localStores[store] ||= []);
        const i = list.findIndex((x) => String(x[key]) === c.key);
        if (c.value === undefined) i >= 0 && list.splice(i, 1);
        else if (i >= 0) list[i] = c.value;
        else list.push(c.value);
      }
    }
    // Only delete the old files once nothing in them is left behind.
    if (clean) for (const path of paths) actions.push({ action: "delete", path, lastCommitId: lastCommit[path] || undefined });
  };

  for (const d of domains) {
    // A domain whose file layout changed: first pull what's still in the old
    // files (three-way, like any round), then write everything in the new
    // layout and delete the old files in the same commit.
    if (d.legacy) await migrateLegacy(d);
    const localFiles = d.recordsToFiles(localStores);
    const dataPaths = [
      ...new Set([...Object.keys(localFiles), ...Object.keys(stored).filter(d.storeForPath), ...tree.map((t) => t.path).filter(d.storeForPath)]),
    ].sort((a, b) => d.rank(d.storeForPath(a)) - d.rank(d.storeForPath(b)) || a.localeCompare(b));
    const merged = Object.fromEntries(d.storeNames.map((n) => [n, []]));

    for (const path of dataPaths) {
      const store = d.storeForPath(path);
      const got = await fetchFile(path);
      let remoteObj = got.obj;
      if (got.text !== undefined) {
        try {
          remoteObj = d.decode(path, parseFile(got.text, path));
        } catch (e) {
          // A broken file is left alone entirely: not pulled, not pushed over.
          invalid.push({ domain: d.id, path, key: null, error: e.message });
          if (stored[path]) next[path] = { ...stored[path], blobId: null };
          merged[store].push(...Object.values(localFiles[path] || {}));
          continue;
        }
      }
      const validate = d.validatorFor(store, merged);
      const localObj = localFiles[path] || {};
      const r = mergeFile({ base: stored[path]?.base || {}, local: localObj, remote: remoteObj, validate });

      for (const c of r.toLocal) changes.push({ store, key: c.key, value: c.value, expected: localObj[c.key] });
      for (const c of r.conflicts) conflicts.push({ domain: d.id, store, path, ...c });
      for (const v of r.invalid) invalid.push({ domain: d.id, store, path, ...v });

      const exists = !!inTree[path];
      let written = null;
      if (d.isSingle(path) && !Object.keys(r.nextRemote).length) {
        // The one record of a one-record file is gone: so is the file.
        if (exists) actions.push({ action: "delete", path, lastCommitId: got.meta?.lastCommitId });
      } else if ((exists || Object.keys(r.nextRemote).length) && !sameRecord(r.nextRemote, remoteObj)) {
        written = serializeFile(d.encode(path, r.nextRemote));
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

    // Derived files the app owns: the summary (when the numbers changed) and
    // the README for Claude (when it differs from this build's copy).
    if (d.buildSummary) {
      let summary = null;
      try {
        summary = d.buildSummary(merged, todayISO);
      } catch (e) {
        // A summary bug must never stop the data itself from syncing.
        invalid.push({ domain: d.id, path: d.summaryPath, key: null, error: `summary not written: ${e.message}` });
      }
      if (summary) await ownJSON(d.summaryPath, summary);
      else if (stored[d.summaryPath]) next[d.summaryPath] = stored[d.summaryPath];
    }
    if (d.readme) await ownText(d.readmePath, d.readme);
    for (const [path, text] of Object.entries(d.ownedFiles || {})) await ownText(path, text);
    // Files the app used to write and no longer does.
    for (const path of d.obsoletePaths || []) if (inTree[path]) actions.push({ action: "delete", path });
  }
  if (rootReadme) await ownText(ROOT_README_PATH, rootReadme);

  let commitId = null;
  if (actions.length) ({ commitId } = await remote.commit(defaultBranch, commitMessage(actions.map((a) => a.path)), actions));

  const applied = changes.length ? await local.apply(changes) : null;
  const skipped = applied?.skipped || 0;

  // Bookkeeping of domains that weren't part of this round stays as it was.
  const files = Object.fromEntries(Object.entries(stored).filter(([p]) => !domains.some((d) => p.startsWith(`${d.dir}/`))));
  for (const [path, n] of Object.entries(next)) {
    files[path] = n.written
      ? { blobId: await gitBlobId(n.written), lastCommitId: commitId, base: n.base }
      : { blobId: n.blobId, lastCommitId: n.lastCommitId, base: n.base };
  }
  await local.writeState({ files });

  return {
    pushed: actions.filter((a) => domains.some((d) => d.storeForPath(a.path))).map((a) => a.path),
    pulled: changes.length - skipped,
    pulledStores: applied?.stores || [],
    skipped,
    conflicts,
    invalid,
  };
}

// Runs a round, starting over (re-reading everything) when the project
// changed underneath it.
export async function syncAll(opts) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await syncOnce({ ...opts, force: attempt > 1 });
    } catch (e) {
      if (e.kind !== "conflict" || attempt >= MAX_ATTEMPTS) throw e;
    }
  }
}
