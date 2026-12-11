import { useEffect, useState } from "react";
import { getSyncStatus, onSyncStatus, getSyncConfig, SYNC_AVAILABLE } from "../lib/hoursSync/scheduler.js";

// Live Hours sync status + config for the UI — see ARCHITECTURE.md §6.2.
export function useHoursSync() {
  const [status, setStatus] = useState(getSyncStatus);
  useEffect(() => onSyncStatus(setStatus), []);
  return { ...status, config: getSyncConfig(), available: SYNC_AVAILABLE };
}
