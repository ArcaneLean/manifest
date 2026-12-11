import { getDB } from "./db.js";
// Every write schedules a GitLab sync (ARCHITECTURE.md §6.2 "GitLab sync").
import { notifyLocalChange } from "./sync/events.js";

export async function listTemplates() {
  const db = await getDB();
  return db.getAll("templates");
}

export async function getTemplate(id) {
  const db = await getDB();
  return db.get("templates", id);
}

export async function putTemplate(template) {
  const db = await getDB();
  await db.put("templates", template);
  notifyLocalChange();
  return template;
}

export async function deleteTemplate(id) {
  const db = await getDB();
  await db.delete("templates", id);
  notifyLocalChange();
}
