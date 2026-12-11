// A week's booking, read-only — Claude books weeks now (hours/README.md in
// the data project, ARCHITECTURE.md §6.2). Days × (code, label) grid, the
// lines' notes, and the bank in / earned / booked / bank out per code.
import { useState } from "react";
import { COLORS } from "../../theme/colors.js";
import { dayLabel, weekLabel, workdays } from "../../lib/hours2/week.js";
import { bookedByCode, bookedByDay } from "../../lib/hours2/booking.js";
import { addInto } from "../../lib/hours2/bank.js";
import { Page, Header, Section, Dot, Badge, fmt, fmtSigned, signColor } from "./ui.jsx";
import { weekInfo, bankBefore, clockContext, sumValues } from "./model.js";
import { codeLabel, codeColor, sortCodeIds } from "./codes.js";
import { DayLog } from "./notes.jsx";

function hm(min) {
  if (!min) return "·";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}:${String(m).padStart(2, "0")}` : `${h}`;
}

const labelName = (codeId, label, codes) => (codes.find((c) => c.id === codeId)?.labels || []).find((l) => l.label === label)?.name;

export default function BookingView({ weekStart, store, now }) {
  const { codes, projects, worklog } = store;
  const info = weekInfo(weekStart, store, clockContext(now));
  const { booking, confirmed } = info;
  const [logDate, setLogDate] = useState(null);

  if (!confirmed)
    return (
      <Page>
        <Header title="~/hours/booking" sub={weekLabel(weekStart)} />
        <Section label="not booked yet">
          <div style={{ fontSize: "12px", color: COLORS.dim, lineHeight: 1.6 }}>
            Ask Claude to book this week: it suggests the booking, you confirm it, and it shows up here.
          </div>
        </Section>
      </Page>
    );

  const lines = booking.lines || [];
  const days = workdays(weekStart);
  const rows = new Map();
  for (const l of lines) {
    const k = `${l.codeId}|${l.label || ""}`;
    if (!rows.has(k)) rows.set(k, { codeId: l.codeId, label: l.label || null, cells: {} });
    rows.get(k).cells[l.date] = (rows.get(k).cells[l.date] || 0) + l.minutes;
  }
  const order = sortCodeIds(new Set(lines.map((l) => l.codeId)), codes, projects);
  const sortedRows = [...rows.values()].sort((a, b) => order.indexOf(a.codeId) - order.indexOf(b.codeId) || (a.label || "").localeCompare(b.label || ""));
  const perDay = bookedByDay(lines);
  const booked = bookedByCode(lines);
  const before = bankBefore(store, weekStart);
  const earned = booking.earned || {};
  const after = addInto(addInto({ ...before }, earned), booked, -1);
  const bankIds = sortCodeIds(new Set([...Object.keys(earned), ...Object.keys(booked), ...Object.keys(before).filter((k) => before[k])]), codes, projects);
  const noted = lines.filter((l) => l.note);
  const when = booking.confirmedAt ? new Date(booking.confirmedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).toLowerCase() : "";

  const cell = { fontSize: "11.5px", textAlign: "right", padding: "5px 0", whiteSpace: "nowrap" };
  const head = { ...cell, color: COLORS.dim, fontSize: "10.5px", fontWeight: 400 };

  return (
    <Page>
      <Header title="~/hours/booking" sub={weekLabel(weekStart)} right={<Badge color={info.stale ? COLORS.amber : COLORS.sage}>{info.stale ? "changed since booked" : "booked"}</Badge>} />

      <Section label={`booked${booking.by ? ` by ${booking.by}` : ""}${when ? ` · ${when}` : ""}`}>
        <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
          <thead>
            <tr>
              <th style={{ ...head, textAlign: "left", width: "32%" }}>code</th>
              {days.map((d) => (
                <th key={d} style={{ ...head, cursor: "pointer", color: logDate === d ? COLORS.amber : COLORS.dim }} onClick={() => setLogDate(logDate === d ? null : d)}>
                  {dayLabel(d).split(" ")[0]}
                </th>
              ))}
              <th style={head}>total</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((r) => (
              <tr key={`${r.codeId}|${r.label}`}>
                <td style={{ fontSize: "11.5px", padding: "5px 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <Dot color={codeColor(r.codeId, codes, projects)} size={6} /> {r.label && <span style={{ color: COLORS.amber }}>{r.label} </span>}
                  {codeLabel(r.codeId, codes, projects)}
                </td>
                {days.map((d) => (
                  <td key={d} style={{ ...cell, color: r.cells[d] ? COLORS.text : COLORS.dim }}>
                    {hm(r.cells[d])}
                  </td>
                ))}
                <td style={{ ...cell, fontWeight: 600 }}>{hm(sumValues(r.cells))}</td>
              </tr>
            ))}
            <tr style={{ borderTop: `1px solid ${COLORS.border}` }}>
              <td style={{ ...cell, textAlign: "left", color: COLORS.dim }}>day</td>
              {days.map((d) => (
                <td key={d} style={{ ...cell, color: COLORS.dim }}>
                  {hm(perDay[d])}
                </td>
              ))}
              <td style={{ ...cell, fontWeight: 600 }}>{hm(sumValues(perDay))}</td>
            </tr>
          </tbody>
        </table>
        {sortedRows.some((r) => r.label) && (
          <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "8px" }}>
            {[...new Set(sortedRows.filter((r) => r.label).map((r) => `${r.label}${labelName(r.codeId, r.label, codes) ? ` = ${labelName(r.codeId, r.label, codes)}` : ""}`))].join(" · ")}
          </div>
        )}
        {logDate && <DayLog date={logDate} day={worklog[logDate]} store={store} />}
        {!logDate && <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "8px" }}>tap a day for its log</div>}
      </Section>

      {noted.length > 0 && (
        <Section label="notes">
          {noted.map((l, i) => (
            <div key={i} style={{ fontSize: "11.5px", padding: "3px 0", lineHeight: 1.5 }}>
              <span style={{ color: COLORS.amber }}>{dayLabel(l.date)}</span>
              <span style={{ color: COLORS.dim }}>
                {" "}
                · {codeLabel(l.codeId, codes, projects)}
                {l.label ? ` · ${l.label}` : ""}:
              </span>{" "}
              {l.note}
            </div>
          ))}
        </Section>
      )}

      <Section label={`bank · gap ${booking.gapMode?.kind === "single" ? `→ ${codeLabel(booking.gapMode.codeId, codes, projects)}` : "proportional"}`}>
        <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
          <thead>
            <tr>
              <th style={{ ...head, textAlign: "left", width: "36%" }}>code</th>
              <th style={head}>in</th>
              <th style={head}>earned</th>
              <th style={head}>booked</th>
              <th style={head}>out</th>
            </tr>
          </thead>
          <tbody>
            {bankIds.map((id) => (
              <tr key={id}>
                <td style={{ fontSize: "11.5px", padding: "5px 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <Dot color={codeColor(id, codes, projects)} size={6} /> {codeLabel(id, codes, projects)}
                </td>
                <td style={{ ...cell, color: signColor(before[id] || 0) }}>{fmtSigned(before[id] || 0)}</td>
                <td style={cell}>{fmt(earned[id] || 0)}</td>
                <td style={cell}>{fmt(booked[id] || 0)}</td>
                <td style={{ ...cell, fontWeight: 600, color: signColor(after[id] || 0) }}>{fmtSigned(after[id] || 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {info.stale && (
          <div style={{ fontSize: "11px", color: COLORS.amber, marginTop: "8px", lineHeight: 1.5 }}>
            The log changed after this week was booked: earned is now {fmt(sumValues(info.earnedRes.earned || {}))}, booked with{" "}
            {fmt(sumValues(earned))}. The bank keeps the booked numbers until Claude re-books the week.
          </div>
        )}
      </Section>
    </Page>
  );
}
