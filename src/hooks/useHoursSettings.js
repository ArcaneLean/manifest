import { useEffect, useState } from "react";
import { onStoresChanged } from "../lib/sync/events.js";
import { getHoursSettings, putHoursSettings } from "../lib/hoursSettingsRepo.js";
import { DEFAULT_SETTINGS } from "../lib/hours2/summary.js";

export function useHoursSettings() {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  // Reloads when a sync pulls changes in (ARCHITECTURE.md §6.2).
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getHoursSettings().then((s) => {
        if (cancelled) return;
        setSettings(s);
        setLoading(false);
      });
    load();
    const off = onStoresChanged(["hoursSettings"], load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const updateSettings = (patch) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      putHoursSettings(next);
      return next;
    });
  };

  return { settings, loading, updateSettings };
}
