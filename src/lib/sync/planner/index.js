// The Planner domain of the GitLab sync — see ARCHITECTURE.md §6.2 and §7
// ("Planner"). Claude and the owner plan days together in planner/ (Claude's
// folder: preferences, the card template, its own README). The app syncs only
// the day notes, planner/days/YYYY-MM-DD.md: free-form markdown, one file per
// day, kept as text. The app shows them and ticks their `- [ ]` checkboxes.
import { defineDomain, ISO_DATE, keyedObject } from "../files.js";
import { dayLabel } from "../../hours2/week.js";
import README from "./README.md?raw";

export function validatePlannerDay(r, key) {
  const e = keyedObject(r, key, "date");
  if (e) return e;
  if (!ISO_DATE.test(key)) return "the file name must be a date: YYYY-MM-DD.md";
  if (typeof r.text !== "string") return "not text";
  return null;
}

export const plannerDomain = defineDomain({
  id: "planner",
  label: "Planner",
  dir: "planner",
  stores: {
    plannerDays: { key: "date", folder: "days", single: true, text: "md", part: (r) => r.date, partPattern: "\\d{4}-\\d{2}-\\d{2}" },
  },
  validatorFor: () => validatePlannerDay,
  // planner/README.md is Claude's own: the app only publishes how it reads the day notes.
  ownedFiles: { "planner/days/README.md": README },
  recordLabel: (store, key) => (ISO_DATE.test(key) ? `plan ${dayLabel(key)}` : `plan ${key}`),
});
