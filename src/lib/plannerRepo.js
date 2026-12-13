import { getDB } from "./db.js";
// Every write schedules a GitLab sync (ARCHITECTURE.md §6.2 "GitLab sync").
import { notifyLocalChange } from "./sync/events.js";

// Planner day notes: { date, text } — exactly these two fields, as the sync
// reads them back from planner/days/<date>.md (see lib/sync/planner).
export async function listPlannerDays() {
  const db = await getDB();
  return db.getAll("plannerDays");
}

export async function getPlannerDay(date) {
  const db = await getDB();
  return db.get("plannerDays", date);
}

export async function putPlannerDay(date, text) {
  const db = await getDB();
  const record = { date, text };
  await db.put("plannerDays", record);
  notifyLocalChange();
  return record;
}

export async function deletePlannerDay(date) {
  const db = await getDB();
  await db.delete("plannerDays", date);
  notifyLocalChange();
}
