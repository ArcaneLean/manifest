// Notes UI — the day note and per-segment notes (ARCHITECTURE.md §7 "Hours
// notes"). Written while logging, read back when deciding codes at booking.
import { useEffect, useState } from "react";
import { COLORS } from "../../theme/colors.js";
import { dayLabel } from "../../lib/hours2/week.js";
import { hasNotes } from "../../lib/hours2/day.js";
import { Dot, timeInputStyle } from "./ui.jsx";
import { codeLabel, codeColor, taskTitle } from "./codes.js";

export const noteInputStyle = { ...timeInputStyle, width: "100%", boxSizing: "border-box", padding: "6px 8px", fontSize: "12px" };

// Tap-to-edit note: shows the text (or a dim "+ note" prompt); tapping opens
// an input that saves on blur / Enter and reverts on Escape.
export function NoteInput({ value, onSave, placeholder = "+ note", style }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value || "");
  useEffect(() => {
    if (!editing) setText(value || "");
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    if ((text || "").trim() !== (value || "")) onSave(text);
  };

  if (editing)
    return (
      <input
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setText(value || "");
            setEditing(false);
          }
        }}
        onClick={(e) => e.stopPropagation()}
        placeholder="note"
        style={{ ...noteInputStyle, ...style }}
      />
    );
  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        setEditing(true);
      }}
      style={{ fontSize: "11.5px", color: value ? COLORS.text : COLORS.dim, cursor: "text", whiteSpace: "pre-wrap", wordBreak: "break-word", ...style }}
    >
      {value || placeholder}
    </div>
  );
}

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
            <span style={{ color: seg.codeId ? codeColor(seg.codeId, codes, projects) : COLORS.dim }}>{seg.codeId ? codeLabel(seg.codeId, codes, projects) : "break"}</span>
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
                <Dot color={s.codeId ? codeColor(s.codeId, codes, projects) : COLORS.dim} size={6} />
                <span style={{ color: COLORS.dim, flexShrink: 0 }}>{s.start}</span>
                <span style={{ flex: 1, minWidth: 0, wordBreak: "break-word" }}>{s.note}</span>
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}
