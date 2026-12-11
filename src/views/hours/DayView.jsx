// One day, read-only — office visit, stats, segments with notes, the
// timeline marker. Claude keeps the hours now (ARCHITECTURE.md §6.2), so
// nothing here edits. See ARCHITECTURE.md §7 ("Hours 2.0").
import { ChevronLeft, ChevronRight } from "lucide-react";
import { COLORS } from "../../theme/colors.js";
import { parseISODate } from "../../lib/dateUtils.js";
import { dayLabel, weekStartOf, addDaysISO, isWeekend } from "../../lib/hours2/week.js";
import { paidMinutes, loggedByCode, unassignedMinutes, sumValues, hasOfficeLunch, isLeave } from "../../lib/hours2/day.js";
import { isConfirmed } from "../../lib/hours2/bank.js";
import { Page, Header, Section, Stats, PickChip, Dot, fmt, fmtSigned, signColor } from "./ui.jsx";
import { codeLabel, codeColor, sortCodeIds, taskTitle, segmentLabel, segmentColor } from "./codes.js";
import { clockContext } from "./model.js";
import { TimelineSection } from "./timeline.jsx";

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export default function DayView({ date, store, now, replace }) {
  const { worklog, codes, projects, settings, bookings, workTasks } = store;
  const ctx = clockContext(now);
  const isToday = date === ctx.todayISO;
  const day = worklog[date] || { date, segments: [] };
  const nowMin = isToday ? ctx.nowMin : undefined;
  const segments = day.segments || [];

  const paid = paidMinutes(day, { lunchMin: settings.lunchMin, nowMin });
  const byCode = loggedByCode(day, nowMin);
  const logged = sumValues(byCode);
  const noCode = unassignedMinutes(day, nowMin);
  const booked = isConfirmed(bookings[weekStartOf(date)]);
  const leave = isLeave(day);

  const nav = (n) => replace({ view: "day", date: addDaysISO(date, n) });
  const full = parseISODate(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).toLowerCase();
  const chevron = { cursor: "pointer", padding: "4px" };
  const line = { fontSize: "12.5px", color: COLORS.text };

  return (
    <Page>
      <Header
        title={`~/hours/${dayLabel(date).replace(" ", "")}`}
        sub={full}
        right={
          <div style={{ display: "flex", gap: "4px" }}>
            <span onClick={() => nav(-1)} style={chevron} aria-label="previous day">
              <ChevronLeft size={18} color={COLORS.dim} />
            </span>
            <span onClick={() => nav(1)} style={chevron} aria-label="next day">
              <ChevronRight size={18} color={COLORS.dim} />
            </span>
          </div>
        }
      />

      {booked && <div style={{ padding: "10px 20px", fontSize: "11.5px", color: COLORS.sage, borderBottom: `1px solid ${COLORS.border}` }}>this week is booked</div>}

      <Section label="stats">
        <Stats
          items={[
            { label: "paid", value: leave ? "leave" : fmt(paid), color: COLORS.amber },
            { label: "logged", value: fmt(logged) },
            { label: "gap", value: fmtSigned(paid - logged - noCode), color: signColor(paid - logged - noCode) },
          ]}
        />
        {noCode > 0 && <div style={{ fontSize: "11px", color: COLORS.amber, marginTop: "10px" }}>{fmt(noCode)} of work has no code yet</div>}
        {day.gapCodeId && !leave && (
          <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "10px" }}>unlogged gap → {codeLabel(day.gapCodeId, codes, projects)}</div>
        )}
        {Object.keys(byCode).length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "12px" }}>
            {sortCodeIds(Object.keys(byCode), codes, projects).map((id) => (
              <PickChip key={id} label={`${codeLabel(id, codes, projects)} ${fmt(byCode[id])}`} color={codeColor(id, codes, projects)} active />
            ))}
          </div>
        )}
      </Section>

      <Section label="office">
        {leave ? (
          <div style={{ ...line, color: COLORS.sage }}>leave day</div>
        ) : day.officeIn ? (
          <div style={line}>
            {day.officeIn}–{day.officeOut || "…"}
            <span style={{ color: COLORS.dim, fontSize: "11px" }}>{hasOfficeLunch(day) ? ` · −${settings.lunchMin}m lunch` : " · no lunch deduction"}</span>
          </div>
        ) : (
          <div style={{ fontSize: "11.5px", color: COLORS.dim }}>
            {isWeekend(date) ? "weekend — counts toward paid and the bank, but isn't booked" : "no office visit — a home day: only logged work counts as paid"}
          </div>
        )}
      </Section>

      {day.note && (
        <Section label="day note">
          <div style={{ fontSize: "12px", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{day.note}</div>
        </Section>
      )}

      <TimelineSection day={day} codes={codes} projects={projects} />

      <Section label="logged">
        {segments.length === 0 ? (
          <div style={{ fontSize: "12px", color: COLORS.dim }}>// nothing logged</div>
        ) : (
          segments.map((seg, i) => {
            const end = seg.end ? toMin(seg.end) : nowMin;
            const len = end != null ? Math.max(0, end - toMin(seg.start)) : null;
            return (
              <div key={i} style={{ padding: "5px 0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12.5px" }}>
                  <Dot color={segmentColor(seg, codes, projects)} />
                  <span style={{ color: COLORS.dim, width: "96px", flexShrink: 0 }}>
                    {seg.start}–{seg.end || "…"}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, color: seg.codeId ? COLORS.text : seg.unassigned ? COLORS.amber : COLORS.dim }}>
                    {segmentLabel(seg, codes, projects)}
                    {seg.codeId && taskTitle(seg.taskId, workTasks) && <span style={{ color: COLORS.dim }}> · {taskTitle(seg.taskId, workTasks)}</span>}
                  </span>
                  <span style={{ fontSize: "11px", color: COLORS.dim, flexShrink: 0 }}>{len != null ? fmt(len) : ""}</span>
                </div>
                {seg.note && (
                  <div style={{ fontSize: "11.5px", marginLeft: "18px", marginTop: "2px", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{seg.note}</div>
                )}
              </div>
            );
          })
        )}
      </Section>
    </Page>
  );
}
