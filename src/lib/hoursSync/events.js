// Tiny pub/sub between the Hours repos, the sync scheduler and the hooks —
// no imports, so it can't create import cycles.
//   local-change: a repo wrote Hours data (schedule a push)
//   data-changed: sync wrote Hours data (hooks reload from IndexedDB)
//   status:       sync status changed (useHoursSync re-renders)
const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

export function emit(event, payload) {
  for (const fn of listeners.get(event) || []) fn(payload);
}

export const notifyLocalChange = () => emit("local-change");
export const onHoursDataChanged = (fn) => on("data-changed", fn);
