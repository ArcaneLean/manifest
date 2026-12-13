// The Task manager domain of the GitLab sync — see ARCHITECTURE.md §6.2.
// Tasks, tags and templates (one-off and recurring), one file each.
import { defineDomain, ISO_DATE, keyedObject } from "../files.js";
import README from "./README.md?raw";

const isBool = (v) => typeof v === "boolean";
const isText = (v) => typeof v === "string" && v.trim() !== "";
const optional = (v, ok) => v == null || ok(v);

function tagList(tags) {
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === "string")) return "tags must be a list of tag ids";
  return null;
}

export function validateTask(t, key) {
  const e = keyedObject(t, key, "id");
  if (e) return e;
  if (!isText(t.text)) return "text must be non-empty text";
  for (const f of ["done", "urgent", "important"]) if (!isBool(t[f])) return `${f} must be true or false`;
  const tags = tagList(t.tags);
  if (tags) return tags;
  for (const f of ["startDate", "dueDate"]) if (!optional(t[f], (v) => ISO_DATE.test(v))) return `${f} must be "YYYY-MM-DD" or null`;
  if (!optional(t.templateId, (v) => typeof v === "string")) return "templateId must be a template id or null";
  if (!optional(t.createdAt, Number.isFinite)) return "createdAt must be a timestamp (ms)";
  if (!optional(t.completedAt, Number.isFinite)) return "completedAt must be a timestamp (ms) or null";
  return validatePlanning(t);
}

const DATE_FIELDS = ["due", "start", "both"];

export function validateRecurring(r) {
  if (r == null) return null;
  if (typeof r !== "object") return "recurring must be an object or null";
  if (r.dateField != null && !DATE_FIELDS.includes(r.dateField)) return `recurring.dateField must be one of ${DATE_FIELDS.join(", ")}`;
  if (r.type === "daily") return null;
  if (r.type === "weekly") {
    if (!Array.isArray(r.days) || !r.days.length || !r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return "recurring.days must be a non-empty list of 0 (Mon) … 6 (Sun)";
    return null;
  }
  if (r.type === "monthly") {
    if (!Number.isInteger(r.day) || r.day < 1 || r.day > 31) return "recurring.day must be 1 … 31";
    return null;
  }
  return 'recurring.type must be "daily", "weekly" or "monthly"';
}

export function validateTemplate(t, key) {
  const e = keyedObject(t, key, "id");
  if (e) return e;
  if (!isText(t.text)) return "text must be non-empty text";
  for (const f of ["urgent", "important"]) if (!isBool(t[f])) return `${f} must be true or false`;
  return tagList(t.tags) || validateRecurring(t.recurring);
}

export function validateTag(t, key) {
  const e = keyedObject(t, key, "id");
  if (e) return e;
  if (!isText(t.name)) return "name must be non-empty text";
  if (typeof t.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(t.color)) return 'color must be a hex color like "#5b8fb9"';
  return null;
}

const WHEN = ["morning", "day", "evening"];
const isMinutes = (v) => Number.isInteger(v) && v >= 0 && v <= 1440;

// Optional planning fields that Claude's day planner reads (planner/README.md in the data
// project). The app keeps them on edit (updateTask spreads the record) but has no UI for them.
export function validatePlanning(t) {
  if (!optional(t.estimatedMinutes, (v) => Number.isFinite(v) && v >= 0)) return "estimatedMinutes must be minutes (0 or more) or null";
  if (t.estimate != null) {
    const e = t.estimate;
    if (typeof e !== "object" || !isMinutes(e.min) || !isMinutes(e.max) || e.min > e.max) return "estimate must be { min, max } in whole minutes with min ≤ max, or null";
  }
  if (!optional(t.after, (v) => Array.isArray(v) && v.every((x) => typeof x === "string"))) return "after must be a list of task ids or null";
  if (!optional(t.when, (v) => WHEN.includes(v))) return `when must be one of ${WHEN.join(", ")} or null`;
  return null;
}

const VALIDATORS = { tasks: validateTask, templates: validateTemplate, tags: validateTag };

export const tasksDomain = defineDomain({
  id: "tasks",
  label: "Task manager",
  dir: "tasks",
  stores: {
    tasks: { key: "id", file: "tasks.json" },
    tags: { key: "id", file: "tags.json" },
    templates: { key: "id", file: "templates.json" },
  },
  validatorFor: (store) => VALIDATORS[store],
  readme: README,
  recordLabel(store, key, record) {
    const name = record?.text || record?.name || key;
    return `${store === "tasks" ? "task" : store === "tags" ? "tag" : "template"} "${name}"`;
  },
});
