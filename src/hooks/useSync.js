import { useEffect, useState } from "react";
import { getSyncStatus, onSyncStatus, getSyncConfig, SYNC_AVAILABLE } from "../lib/sync/scheduler.js";

// Live GitLab sync status + config for the UI — see ARCHITECTURE.md §6.2.
export function useSync() {
  const [status, setStatus] = useState(getSyncStatus);
  useEffect(() => onSyncStatus(setStatus), []);
  return { ...status, config: getSyncConfig(), available: SYNC_AVAILABLE };
}
