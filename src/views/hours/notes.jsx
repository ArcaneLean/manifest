// Notes UI — the day note and per-segment notes (ARCHITECTURE.md §7 "Hours
// notes"), shown read-only on the week and booking views.
import { COLORS } from "../../theme/colors.js";
import { dayLabel } from "../../lib/hours2/week.js";
import { hasNotes } from "../../lib/hours2/day.js";
import { Dot } from "./ui.jsx";
import { taskTitle, segmentLabel, segmentColor } from "./codes.js";

// One day's log as read-only context: day note, then every segment with its
// code, task and note. Used under the booking grid.
export function DayLog({ date, day, store }) {
  const { codes, projects, workTasks } = store;
  const segments = day?.segments || [];
  return (
    <div style={{ marginTop: "12px", padding: "10px 12px", border: `1px solid ${COLORS.border}`, borderRadius: "8px" }}>
      <div style={{ fontSize: "11.5px", marginBottom: segments.length ? "8px" : 0 }}>
        <span style={{ color: COLORS.amber }}>{dayLabel(date)}</span>
        {day?.note ? <span style={{ color: COLORS.text }}> · {day.note}</span> : null}
      </div>
      {segments.length === 0 && <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "4px" }}>// nothing logged</div>}
      {segments.map((seg, i) => (
        <div key={i} style={{ display: "flex", gap: "8px", alignItems: "baseline", padding: "3px 0", fontSize: "11.5px" }}>
          <span style={{ color: COLORS.dim, width: "82px", flexShrink: 0 }}>
            {seg.start}–{seg.end || "…"}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ color: segmentColor(seg, codes, projects) }}>{segmentLabel(seg, codes, projects)}</span>
            {seg.codeId && taskTitle(seg.taskId, workTasks) && <span style={{ color: COLORS.dim }}> · {taskTitle(seg.taskId, workTasks)}</span>}
            {seg.note && <div style={{ color: COLORS.text, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{seg.note}</div>}
          </span>
        </div>
      ))}
    </div>
  );
}

// Every note in a week, day by day — only days that have any.
export function WeekNotes({ days, store, onOpenDay }) {
  const { codes, projects } = store;
  const withNotes = days.filter((d) => hasNotes(d.day));
  if (!withNotes.length) return null;
  return (
    <div>
      {withNotes.map(({ date, day }) => (
        <div key={date} onClick={() => onOpenDay(date)} style={{ marginBottom: "10px", cursor: "pointer" }}>
          <div style={{ fontSize: "11.5px", marginBottom: "3px" }}>
            <span style={{ color: COLORS.amber }}>{dayLabel(date)}</span>
            {day.note && <span style={{ color: COLORS.text }}> · {day.note}</span>}
          </div>
          {(day.segments || [])
            .filter((s) => s.note)
            .map((s, i) => (
              <div key={i} style={{ display: "flex", gap: "8px", alignItems: "baseline", fontSize: "11.5px", padding: "2px 0 2px 10px" }}>
                <Dot color={segmentColor(s, codes, projects)} size={6} />
                <span style={{ color: COLORS.dim, flexShrink: 0 }}>{s.start}</span>
                <span style={{ flex: 1, minWidth: 0, wordBreak: "break-word" }}>{s.note}</span>
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}
