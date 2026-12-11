import { getDB } from "./db.js";
// Every write schedules a GitLab sync (ARCHITECTURE.md §6.2 "GitLab sync").
import { notifyLocalChange } from "./sync/events.js";

export async function listTags() {
  const db = await getDB();
  return db.getAll("tags");
}

export async function putTag(tag) {
  const db = await getDB();
  await db.put("tags", tag);
  notifyLocalChange();
  return tag;
}

// Tag deletion doesn't cascade — see ARCHITECTURE.md §7 ("Tag deletion
// cascade", still undecided). Stale tag ids left on tasks/templates are
// filtered out at render time (tagById lookup returns undefined).
export async function deleteTag(id) {
  const db = await getDB();
  await db.delete("tags", id);
  notifyLocalChange();
}
