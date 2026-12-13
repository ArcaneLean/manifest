import { useEffect, useState } from "react";
import { listPlannerDays, getPlannerDay, putPlannerDay, deletePlannerDay } from "../lib/plannerRepo.js";
import { setCheck } from "../lib/planner/note.js";
import { onStoresChanged } from "../lib/sync/events.js";

// Planner day notes (ARCHITECTURE.md §7 "Planner"), newest first. Reloads
// when a sync pulls a note Claude wrote.
export function usePlannerDays() {
  const [days, setDays] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = () =>
    listPlannerDays().then((all) => {
      setDays(all.sort((a, b) => b.date.localeCompare(a.date)));
      setLoading(false);
    });

  useEffect(() => {
    load();
    return onStoresChanged(["plannerDays"], load);
  }, []);

  const save = async (date, text) => {
    await putPlannerDay(date, text);
    await load();
  };

  // Ticks one checkbox on the note as it is in the database now (a sync may
  // have changed it since it was shown). `expected` is the line as shown.
  // Returns false when that line is gone.
  const tick = async (date, line, checked, expected) => {
    const current = await getPlannerDay(date);
    const next = current && setCheck(current.text, line, checked, expected);
    if (next == null) {
      await load();
      return false;
    }
    await save(date, next);
    return true;
  };

  const remove = async (date) => {
    await deletePlannerDay(date);
    await load();
  };

  return { days, loading, save, tick, remove };
}
