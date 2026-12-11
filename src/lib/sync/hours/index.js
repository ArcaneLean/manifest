// The Hours domain of the GitLab sync — see ARCHITECTURE.md §6.2.
import { defineDomain } from "../files.js";
import { validatorFor } from "./validate.js";
import { buildSummary } from "./summary.js";
import { dayLabel, weekLabel } from "../../hours2/week.js";
import README from "./README.md?raw";

export const hoursDomain = defineDomain({
  id: "hours",
  label: "Hours",
  dir: "hours",
  stores: {
    projects: { key: "id", file: "projects.json" },
    bookingcodes: { key: "id", file: "codes.json" },
    bookings: { key: "weekStart", file: "bookings.json" },
    hoursSettings: { key: "id", file: "settings.json" },
    // One file per month keeps files small, and a day's edit only touches its month.
    worklog: { key: "date", folder: "worklog", part: (r) => String(r.date).slice(0, 7), partPattern: "\\d{4}-\\d{2}" },
  },
  // Codes first, so days are validated against the codes this round ends with.
  rank: { bookingcodes: 0, worklog: 2 },
  validatorFor,
  buildSummary,
  readme: README,
  recordLabel(store, key, record) {
    if (store === "worklog") return /^\d{4}-\d{2}-\d{2}$/.test(key) ? dayLabel(key) : key;
    if (store === "bookings") return `booking ${weekLabel(key)}`;
    if (store === "bookingcodes") return `code ${record?.name || key}`;
    if (store === "projects") return `project ${record?.name || key}`;
    return "hours settings";
  },
});
