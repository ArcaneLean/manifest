import { parseISODate } from "../../lib/dateUtils.js";

// "Sun 13 Dec", the way Claude and the owner write dates.
export function dayTitle(iso) {
  return parseISODate(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

// A note title without its leading date ("Mon 14 Dec: office day" -> "office day"), since
// the date is shown next to it anyway. The whole title when it doesn't start with the date.
export function titleRest(title, iso) {
  if (!title) return "";
  const d = dayTitle(iso);
  if (title.toLowerCase().startsWith(d.toLowerCase())) return title.slice(d.length).replace(/^[\s:,–—-]+/, "");
  return title;
}
