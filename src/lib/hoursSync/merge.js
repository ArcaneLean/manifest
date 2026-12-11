// Three-way merge of one data file, per record — see ARCHITECTURE.md §6.2
// ("Hours sync"). `base` is the file as it was at the last successful sync,
// `local` what this device has now, `remote` what's in the project now.
//
//   only local changed  -> push local
//   only remote changed -> pull remote
//   both changed alike  -> nothing to do
//   both changed        -> the repo wins; the local version is reported as a
//                          conflict so the app can offer "use mine"
//
// A remote record that fails `validate` is never pulled: local stays as it
// is, the repo keeps the bad record (nothing pushed over it), and the base
// keeps its old value so the problem is reported again until it's fixed.
import { sameRecord } from "./layout.js";

export function mergeFile({ base = {}, local = {}, remote = {}, validate = () => null }) {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  const nextRemote = { ...remote };
  const nextBase = {};
  const toLocal = []; // [{ key, value }] — value undefined = delete
  const conflicts = []; // [{ key, local, remote }]
  const invalid = []; // [{ key, error }]

  for (const key of keys) {
    const b = base[key];
    const l = local[key];
    const r = remote[key];
    const localChanged = !sameRecord(l, b);
    const remoteChanged = !sameRecord(r, b);

    if (remoteChanged && r !== undefined) {
      const error = validate(r, key);
      if (error) {
        invalid.push({ key, error });
        if (b !== undefined) nextBase[key] = b;
        continue;
      }
    }

    let merged;
    if (!remoteChanged) {
      merged = l;
      if (localChanged) {
        if (l === undefined) delete nextRemote[key];
        else nextRemote[key] = l;
      }
    } else {
      merged = r;
      if (!sameRecord(l, r)) {
        toLocal.push({ key, value: r });
        // Losing a local *edit* is worth reporting; losing a local delete,
        // or a record the repo deleted that wasn't touched here, isn't.
        if (localChanged && l !== undefined) conflicts.push({ key, local: l, remote: r });
      }
    }
    if (merged !== undefined) nextBase[key] = merged;
  }
  return { nextRemote, nextBase, toLocal, conflicts, invalid };
}
