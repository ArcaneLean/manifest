// One day — office visit, lunch/leave toggles, stats, and the segment list
// editor. See ARCHITECTURE.md §7 ("Hours 2.0").
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { COLORS } from "../../theme/colors.js";
import { parseISODate } from "../../lib/dateUtils.js";
import { dayLabel, weekStartOf, addDaysISO, isWeekend } from "../../lib/hours2/week.js";
import { paidMinutes, loggedByCode, sumValues, hasOfficeLunch, isLeave, withNote, withPick, unassignedGroups, NO_CODE } from "../../lib/hours2/day.js";
import { isConfirmed } from "../../lib/hours2/bank.js";
import { ConfirmDialog } from "../../components/ConfirmDialog.jsx";
import { Page, Header, Section, Stats, PickChip, BracketCheck, Dot, timeInputStyle, primaryBtnStyle, secondaryBtnStyle, linkStyle, fmt, fmtSigned, signColor } from "./ui.jsx";
import { TodayPanel } from "./TodayPanel.jsx";
import { codeLabel, codeColor, pickableCodes, sortCodeIds, taskTitle, segmentLabel, segmentColor, NO_CODE_LABEL } from "./codes.js";
import { clockContext } from "./model.js";
import { NoteInput, noteInputStyle } from "./notes.jsx";
import { TimelineSection } from "./timeline.jsx";

function SegmentRow({ seg, store, onChange, onRemove }) {
  const { codes, projects } = store;
  const options = pickableCodes(codes, projects);
  const known = !seg.codeId || options.some((c) => c.id === seg.codeId);
  return (
    <div style={{ marginBottom: "10px" }}>
    <div style={{ display: "flex", gap: "6px", alignItems: "center", marginBottom: "4px" }}>
      <Dot color={segmentColor(seg, codes, projects)} />
      <select
        value={seg.codeId || (seg.unassigned ? NO_CODE : "")}
        // A break isn't work on a task, so it drops the task link (withPick).
        onChange={(e) => onChange(withPick(seg, e.target.value || null))}
        style={{ ...timeInputStyle, flex: 1, padding: "6px 4px", minWidth: 0 }}
      >
        <option value="">break</option>
        <option value={NO_CODE}>{NO_CODE_LABEL}</option>
        {!known && <option value={seg.codeId}>{codeLabel(seg.codeId, codes, projects)} (archived)</option>}
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {codeLabel(c.id, codes, projects)}
          </option>
        ))}
      </select>
      <input type="time" value={seg.start} onChange={(e) => onChange({ ...seg, start: e.target.value })} style={{ ...timeInputStyle, width: "88px", padding: "6px 4px" }} />
      <span style={{ color: COLORS.dim, fontSize: "11px" }}>–</span>
      <input type="time" value={seg.end || ""} onChange={(e) => onChange({ ...seg, end: e.target.value || null })} style={{ ...timeInputStyle, width: "88px", padding: "6px 4px" }} />
      <span onClick={onRemove} style={{ cursor: "pointer", flexShrink: 0 }} aria-label="remove segment">
        <X size={14} color={COLORS.dim} />
      </span>
    </div>
      <input
        value={seg.note || ""}
        onChange={(e) => onChange({ ...seg, note: e.target.value })}
        placeholder="note (optional)"
        style={{ ...noteInputStyle, marginLeft: "14px", width: "calc(100% - 34px)" }}
      />
    </div>
  );
}

// Work logged on "no code yet", grouped by note, each group put on a code in
// one tap — the end-of-day step of logging on notes only (ARCHITECTURE.md §7
// "Hours notes"). Single segments can still be changed in the editor below.
function AssignSection({ date, day, store, nowMin }) {
  const { codes, projects, assignCode } = store;
  const groups = unassignedGroups(day, nowMin);
  const [openKey, setOpenKey] = useState(null);
  if (!groups.length) return null;
  const total = groups.reduce((s, g) => s + g.minutes, 0);
  return (
    <Section label={`to assign · ${fmt(total)} on ${NO_CODE_LABEL}`}>
      {groups.map((g) => {
        const key = g.note.toLowerCase();
        const open = openKey === key;
        return (
          <div key={key} style={{ marginBottom: "10px" }}>
            <div onClick={() => setOpenKey(open ? null : key)} style={{ display: "flex", gap: "10px", alignItems: "baseline", fontSize: "12.5px", cursor: "pointer" }}>
              <span style={{ flex: 1, minWidth: 0, wordBreak: "break-word", color: g.note ? COLORS.text : COLORS.dim }}>{g.note || "// no note"}</span>
              <span style={{ color: COLORS.dim, fontSize: "11px", flexShrink: 0 }}>
                {g.indexes.length > 1 ? `${g.indexes.length}× · ` : ""}
                <span style={{ color: COLORS.amber, fontWeight: 600 }}>{fmt(g.minutes)}</span> {open ? "▾" : "▸"}
              </span>
            </div>
            {open && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "8px" }}>
                {pickableCodes(codes, projects).map((c) => (
                  <PickChip
                    key={c.id}
                    label={codeLabel(c.id, codes, projects)}
                    color={codeColor(c.id, codes, projects)}
                    active={false}
                    onClick={() => {
                      assignCode(date, g.indexes, c.id);
                      setOpenKey(null);
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div style={{ fontSize: "11px", color: COLORS.dim }}>tap a note to put all its time on a code · one segment at a time: edit below</div>
    </Section>
  );
}

export default function DayView({ date, store, now, go, replace }) {
  const { worklog, codes, projects, settings, updateDay, clearDay, bookings, workTasks, setDayNote, setSegmentNote } = store;
  const ctx = clockContext(now);
  const isToday = date === ctx.todayISO;
  const day = worklog[date] || { date, segments: [] };
  const nowMin = isToday ? ctx.nowMin : undefined;

  const [draft, setDraft] = useState(null); // segments being edited, or null
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => setDraft(null), [date]);

  const segments = draft || day.segments || [];
  const preview = { ...day, segments };
  const paid = paidMinutes(preview, { lunchMin: settings.lunchMin, nowMin });
  const byCode = loggedByCode(preview, nowMin);
  const logged = sumValues(byCode);
  const booked = isConfirmed(bookings[weekStartOf(date)]);

  const patch = (p) => updateDay(date, (d) => ({ ...d, ...p }));

  const nav = (n) => replace({ view: "day", date: addDaysISO(date, n) });
  const weekend = isWeekend(date);

  const startEdit = () => setDraft((day.segments || []).map((s) => ({ ...s })));
  const editRow = (i, next) => setDraft((prev) => prev.map((s, idx) => (idx === i ? next : s)));
  const removeRow = (i) => setDraft((prev) => prev.filter((_, idx) => idx !== i));
  const addRow = () =>
    setDraft((prev) => {
      const base = prev || [];
      const last = base[base.length - 1];
      const start = last?.end || last?.start || day.officeIn || "09:00";
      if (last?.unassigned) return [...base, { start, end: null, codeId: null, unassigned: true }];
      return [...base, { start, end: null, codeId: last?.codeId ?? pickableCodes(codes, projects)[0]?.id ?? null }];
    });
  const saveEdit = () => {
    const cleaned = draft
      .filter((s) => s.start)
      .map((s) => withNote(s, s.note))
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    updateDay(date, (d) => ({ ...d, segments: cleaned }));
    setDraft(null);
  };

  const full = parseISODate(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).toLowerCase();
  const chevron = { cursor: "pointer", padding: "4px" };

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

      {booked && (
        <div style={{ padding: "10px 20px", fontSize: "11.5px", color: COLORS.amber, borderBottom: `1px solid ${COLORS.border}` }}>
          this week is booked — changing hours here flags it for re-confirming
        </div>
      )}

      {isToday && !isLeave(day) && <TodayPanel date={date} day={worklog[date]} now={now} store={store} showDayNote={false} />}

      {!draft && <AssignSection date={date} day={day} store={store} nowMin={nowMin} />}

      <TimelineSection day={day} codes={codes} projects={projects} />

      <Section label="day note">
        <NoteInput value={day.note} onSave={(t) => setDayNote(date, t)} placeholder="+ add a note for the day" />
      </Section>

      <Section label="stats">
        <Stats
          items={[
            { label: "paid", value: isLeave(day) ? "leave" : fmt(paid), color: COLORS.amber },
            { label: "logged", value: fmt(logged) },
            { label: "gap", value: fmtSigned(paid - logged), color: signColor(paid - logged) },
          ]}
        />
        {!isLeave(day) && (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "12px" }}>
            <span style={{ fontSize: "11px", color: COLORS.dim, flexShrink: 0 }}>unlogged gap →</span>
            <select
              aria-label="code for this day's unlogged gap"
              value={day.gapCodeId || ""}
              onChange={(e) => {
                const gapCodeId = e.target.value;
                updateDay(date, ({ gapCodeId: _old, ...d }) => (gapCodeId ? { ...d, gapCodeId } : d));
              }}
              style={{ ...timeInputStyle, flex: 1, minWidth: 0, padding: "5px 6px", fontSize: "12px" }}
            >
              <option value="">week default (set when booking)</option>
              {day.gapCodeId && !pickableCodes(codes, projects).some((c) => c.id === day.gapCodeId) && (
                <option value={day.gapCodeId}>{codeLabel(day.gapCodeId, codes, projects)} (archived)</option>
              )}
              {pickableCodes(codes, projects).map((c) => (
                <option key={c.id} value={c.id}>
                  {codeLabel(c.id, codes, projects)}
                </option>
              ))}
            </select>
          </div>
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
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
          <input
            type="time"
            aria-label="arrived"
            value={day.officeIn || ""}
            onChange={(e) => patch({ officeIn: e.target.value || null })}
            style={{ ...timeInputStyle, width: "124px" }}
          />
          <span style={{ color: COLORS.dim, fontSize: "11px" }}>–</span>
          <input
            type="time"
            aria-label="left"
            value={day.officeOut || ""}
            onChange={(e) => patch({ officeOut: e.target.value || null })}
            style={{ ...timeInputStyle, width: "124px" }}
          />
          {(day.officeIn || day.officeOut) && (
            <span onClick={() => patch({ officeIn: null, officeOut: null, officeLunch: undefined })} style={linkStyle}>
              clear
            </span>
          )}
        </div>
        <div style={{ display: "flex", gap: "18px", flexWrap: "wrap" }}>
          {day.officeIn && <BracketCheck checked={hasOfficeLunch(day)} onChange={(v) => patch({ officeLunch: v })} label={`office lunch (−${settings.lunchMin}m)`} />}
          {!weekend && <BracketCheck checked={isLeave(day)} onChange={(v) => patch({ dayOff: v ? "leave" : null })} label="leave day" />}
        </div>
        {weekend && <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "10px" }}>weekend — counts toward paid and the bank, but isn't booked</div>}
        {!day.officeIn && !isLeave(day) && <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "10px" }}>no office visit — a home day: only logged work counts as paid</div>}
      </Section>

      <Section
        label="logged"
        right={
          !draft && (
            <span onClick={startEdit} style={linkStyle}>
              edit
            </span>
          )
        }
      >
        {draft ? (
          <>
            {draft.map((seg, i) => (
              <SegmentRow key={i} seg={seg} store={store} onChange={(next) => editRow(i, next)} onRemove={() => removeRow(i)} />
            ))}
            <div onClick={addRow} style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11.5px", color: COLORS.dim, cursor: "pointer", margin: "4px 0 14px" }}>
              <Plus size={12} /> add segment
            </div>
            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button onClick={() => setDraft(null)} style={secondaryBtnStyle}>
                cancel
              </button>
              <button onClick={saveEdit} style={primaryBtnStyle}>
                save
              </button>
            </div>
          </>
        ) : segments.length === 0 ? (
          <div style={{ fontSize: "12px", color: COLORS.dim }}>
            // nothing logged ·{" "}
            <span onClick={() => { startEdit(); addRow(); }} style={linkStyle}>
              add
            </span>
          </div>
        ) : (
          segments.map((seg, i) => (
            <div key={i} style={{ padding: "5px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12.5px" }}>
                <Dot color={segmentColor(seg, codes, projects)} />
                <span style={{ color: COLORS.dim, width: "96px" }}>
                  {seg.start}–{seg.end || "…"}
                </span>
                <span style={{ flex: 1, minWidth: 0, color: seg.codeId ? COLORS.text : seg.unassigned ? COLORS.amber : COLORS.dim }}>
                  {segmentLabel(seg, codes, projects)}
                  {seg.codeId && taskTitle(seg.taskId, workTasks) && <span style={{ color: COLORS.dim }}> · {taskTitle(seg.taskId, workTasks)}</span>}
                </span>
              </div>
              <NoteInput value={seg.note} onSave={(t) => setSegmentNote(date, i, t)} style={{ marginLeft: "18px", marginTop: "2px" }} />
            </div>
          ))
        )}
      </Section>

      {worklog[date] && (
        <div style={{ padding: "16px 20px" }}>
          <span onClick={() => setConfirmClear(true)} style={linkStyle}>
            clear day
          </span>
        </div>
      )}

      {confirmClear && (
        <ConfirmDialog
          title="clear this day?"
          message={`Removes the office visit, leave flag, notes and every logged segment on ${full}.`}
          confirmLabel="clear"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            clearDay(date);
            setDraft(null);
            setConfirmClear(false);
          }}
        />
      )}
    </Page>
  );
}
