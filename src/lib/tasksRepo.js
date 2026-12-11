import { getDB } from "./db.js";
// Every write schedules a GitLab sync (ARCHITECTURE.md §6.2 "GitLab sync").
import { notifyLocalChange } from "./sync/events.js";

export async function listTasks() {
  const db = await getDB();
  return db.getAll("tasks");
}

export async function putTask(task) {
  const db = await getDB();
  await db.put("tasks", task);
  notifyLocalChange();
  return task;
}

export async function deleteTask(id) {
  const db = await getDB();
  await db.delete("tasks", id);
  notifyLocalChange();
}
