// The Hours domain of the GitLab sync — see ARCHITECTURE.md §6.2. Claude
// (work laptop, GitLab connector) is the only writer of Hours: the app shows
// it read-only, and publishes the README and the calculator script
// (tools/hours.mjs) Claude runs for the numbers.
import { defineDomain } from "../files.js";
import { validatorFor } from "./validate.js";
import { dayLabel, weekLabel } from "../../hours2/week.js";
import README from "./README.md?raw";
import CALCULATOR from "./tools/hours.mjs?raw";

const year = (iso) => String(iso).slice(0, 4);

const RANK = { bookingcodes: 0, worklog: 2, bookings: 2 };

const LABELS = {
  recordLabel(store, key, record) {
    if (store === "worklog") return /^\d{4}-\d{2}-\d{2}$/.test(key) ? dayLabel(key) : key;
    if (store === "bookings") return /^\d{4}-\d{2}-\d{2}$/.test(key) ? `booking ${weekLabel(key)}` : key;
    if (store === "bookingcodes") return `code ${record?.name || key}`;
    if (store === "projects") return `project ${record?.name || key}`;
    return "hours settings";
  },
};

// Until v2 of the layout: a file per month of days and one bookings file.
// Only read, to move what's in them into the new layout (engine.js).
export const legacyHoursLayout = defineDomain({
  id: "hours",
  label: "Hours",
  dir: "hours",
  stores: {
    worklog: { key: "date", folder: "worklog", part: (r) => String(r.date).slice(0, 7), partPattern: "\\d{4}-\\d{2}" },
    bookings: { key: "weekStart", file: "bookings.json" },
  },
  rank: RANK,
  validatorFor,
});

export const hoursDomain = defineDomain({
  id: "hours",
  label: "Hours",
  dir: "hours",
  stores: {
    projects: { key: "id", file: "projects.json" },
    bookingcodes: { key: "id", file: "codes.json" },
    hoursSettings: { key: "id", file: "settings.json" },
    // One file per day and per booked week, so each thing Claude does (an
    // arrival, a timeline, a booking) writes one small file.
    worklog: { key: "date", folder: "days", single: true, part: (r) => `${year(r.date)}/${r.date}`, partPattern: "\\d{4}/\\d{4}-\\d{2}-\\d{2}" },
    bookings: { key: "weekStart", folder: "bookings", single: true, part: (r) => `${year(r.weekStart)}/${r.weekStart}`, partPattern: "\\d{4}/\\d{4}-\\d{2}-\\d{2}" },
  },
  rank: RANK,
  validatorFor,
  readme: README,
  ownedFiles: { "hours/tools/hours.mjs": CALCULATOR },
  // The app no longer writes a summary: Claude runs tools/hours.mjs instead.
  obsoletePaths: ["hours/summary.json"],
  legacy: legacyHoursLayout,
  ...LABELS,
});
