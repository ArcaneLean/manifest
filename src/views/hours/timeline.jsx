// The end-of-day timeline marker: a day Claude rebuilt from ActivityTracker,
// chats, calendar, mail and Slack carries `day.timeline` ({ by, at, summary,
// before }) — see ARCHITECTURE.md §6.2 ("Hours sync"). Shown on the day view
// with the hand log as it was before, so what changed is easy to see.
import { useState } from "react";
import { COLORS } from "../../theme/colors.js";
import { Section, linkStyle } from "./ui.jsx";
import { segmentLabel, segmentColor } from "./codes.js";
import { Dot } from "./ui.jsx";

export function hasTimeline(day) {
  return !!day && !!day.timeline && typeof day.timeline === "object";
}

function when(at) {
  const d = new Date(at);
  return isNaN(d) ? "" : d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).toLowerCase();
}

export function TimelineSection({ day, codes, projects }) {
  const [showBefore, setShowBefore] = useState(false);
  if (!hasTimeline(day)) return null;
  const t = day.timeline;
  const before = t.before && Array.isArray(t.before.segments) ? t.before : null;
  return (
    <Section
      label={`timeline · by ${t.by || "claude"}${t.at ? " · " + when(t.at) : ""}`}
      right={before && <span onClick={() => setShowBefore((v) => !v)} style={linkStyle}>{showBefore ? "hide earlier version" : "show earlier version"}</span>}
    >
      {t.summary && <div style={{ fontSize: "12px", lineHeight: 1.5 }}>{t.summary}</div>}
      {showBefore && before && (
        <div style={{ marginTop: "10px", paddingLeft: "10px", borderLeft: `2px solid ${COLORS.border}` }}>
          <div style={{ fontSize: "10.5px", color: COLORS.dim, marginBottom: "6px" }}>the day before this timeline</div>
          {before.segments.length === 0 && <div style={{ fontSize: "11.5px", color: COLORS.dim }}>nothing logged</div>}
          {before.segments.map((s, i) => (
            <div key={i} style={{ display: "flex", gap: "8px", alignItems: "baseline", fontSize: "11.5px", marginBottom: "4px" }}>
              <span style={{ color: COLORS.dim, whiteSpace: "nowrap" }}>
                {s.start}–{s.end || "…"}
              </span>
              <Dot color={segmentColor(s, codes, projects)} size={6} />
              <span>
                {segmentLabel(s, codes, projects)}
                {s.note && <span style={{ color: COLORS.dim }}> · {s.note}</span>}
              </span>
            </div>
          ))}
          {before.note && <div style={{ fontSize: "11.5px", color: COLORS.dim, marginTop: "4px" }}>day note: {before.note}</div>}
        </div>
      )}
    </Section>
  );
}
