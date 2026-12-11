import { getDB } from "./db.js";
// Every write schedules a Hours sync (ARCHITECTURE.md §6.2 "Hours sync").
import { notifyLocalChange } from "./hoursSync/events.js";

export async function listWorklog() {
  const db = await getDB();
  return db.getAll("worklog");
}

export async function putWorklogEntry(entry) {
  const db = await getDB();
  await db.put("worklog", entry);
  notifyLocalChange();
  return entry;
}

export async function deleteWorklogEntry(date) {
  const db = await getDB();
  await db.delete("worklog", date);
  notifyLocalChange();
}
