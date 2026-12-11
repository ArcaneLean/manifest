// Tiny pub/sub between the repos, the sync scheduler and the hooks — no
// imports, so it can't create import cycles.
//   local-change: a repo wrote synced data (schedule a push)
//   data-changed: sync (or a background fix-up) wrote data; payload = the
//                 store names, so hooks reload only for their own stores
//   status:       sync status changed (useSync re-renders)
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
export const emitDataChanged = (stores) => emit("data-changed", stores);

// Calls `fn` whenever any of `stores` changed underneath the app.
export function onStoresChanged(stores, fn) {
  return on("data-changed", (changed) => {
    if (!changed || changed.some((s) => stores.includes(s))) fn();
  });
}
