// Hours root, read-only — bank, today, one row per week. Claude keeps the
// hours (ARCHITECTURE.md §6.2); see §7 ("Hours 2.0").
import { COLORS } from "../../theme/colors.js";
import { weekLabel } from "../../lib/hours2/week.js";
import { Page, Header, Section, Row, Badge } from "./ui.jsx";
import { paidMinutes, isLeave, openSegment } from "../../lib/hours2/day.js";
import { SyncStatusLine } from "../SyncView.jsx";
import { fmt, fmtSigned, signColor, linkStyle } from "./ui.jsx";
import { weekInfo, weeksToShow, bankNow, bankBefore, sumValues, clockContext } from "./model.js";

export const STATUS_BADGE = {
  booked: { label: "booked", color: COLORS.sage },
  changed: { label: "changed since booked", color: COLORS.amber },
  unbooked: { label: "unbooked", color: COLORS.amber },
  current: { label: "this week", color: COLORS.dim },
  future: { label: "upcoming", color: COLORS.dim },
};

export function WeekBadge({ info }) {
  if (!info.inBank) return <Badge>before bank start</Badge>;
  const b = STATUS_BADGE[info.status];
  return <Badge color={b.color}>{b.label}</Badge>;
}

// Today at a glance: office times as Claude marked them, paid so far.
function TodayRow({ date, day, nowMin, lunchMin, onOpen }) {
  const running = !!day && ((day.officeIn && !day.officeOut) || !!openSegment(day));
  let what = "nothing yet — tell Claude when you're in";
  if (isLeave(day)) what = "leave";
  else if (day?.officeIn) what = `office ${day.officeIn}–${day.officeOut || "…"}`;
  else if (day?.segments?.length) what = "home";
  return (
    <Section label="today" right={<span onClick={onOpen} style={linkStyle}>day →</span>}>
      <div onClick={onOpen} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", cursor: "pointer", fontSize: "12.5px" }}>
        <span style={{ color: day ? COLORS.text : COLORS.dim }}>{what}</span>
        {day && !isLeave(day) && (
          <span style={{ color: COLORS.amber, fontWeight: 600 }}>
            {fmt(paidMinutes(day, { lunchMin, nowMin }))}
            {running && <span style={{ color: COLORS.dim, fontWeight: 400 }}> so far</span>}
          </span>
        )}
      </div>
    </Section>
  );
}

export default function WeeksView({ store, now, go }) {
  const ctx = clockContext(now);
  const bank = bankNow(store);
  const bankTotal = sumValues(bank);
  const weeks = weeksToShow(store, ctx).map((w) => weekInfo(w, store, ctx));
  const loading = store.loading;
  const dateStr = now.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" }).toLowerCase();
  const timeStr = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

  return (
    <Page>
      <Header title="~/hours" sub={`${dateStr} · ${timeStr}`} />
      <SyncStatusLine domain="hours" onOpen={() => go({ view: "sync" })} />

      <Section
        label="bank"
        right={
          <span onClick={() => go({ view: "bank" })} style={linkStyle}>
            per code →
          </span>
        }
      >
        <div
          onClick={() => go({ view: "bank" })}
          style={{
            fontSize: "28px",
            fontWeight: 600,
            color: signColor(bankTotal),
            textShadow: `0 0 8px ${bankTotal >= 0 ? COLORS.sage : COLORS.amberDim}`,
            cursor: "pointer",
          }}
        >
          {loading ? "—" : fmtSigned(bankTotal)}
        </div>
      </Section>

      <TodayRow date={ctx.todayISO} day={store.worklog[ctx.todayISO]} nowMin={ctx.nowMin} lunchMin={store.settings.lunchMin} onOpen={() => go({ view: "day", date: ctx.todayISO })} />

      <div>
        {weeks.map((info) => {
          const { summary: s } = info;
          const left = info.isCurrent ? s.bookable - sumValues(bankBefore(store, info.weekStart)) - s.paid : null;
          return (
            <Row key={info.weekStart} onClick={() => go({ view: "week", weekStart: info.weekStart })} style={{ opacity: info.inBank ? 1 : 0.55 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                <span style={{ fontSize: "13px", color: COLORS.text }}>{weekLabel(info.weekStart)}</span>
                <WeekBadge info={info} />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11.5px", color: COLORS.dim }}>
                <span>
                  bookable {fmt(s.bookable)} · paid <span style={{ color: COLORS.text }}>{fmt(s.paid)}</span>
                </span>
                <span style={{ color: signColor(s.diff), fontWeight: 600 }}>{fmtSigned(s.diff)}</span>
              </div>
              {left !== null && (
                <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "4px" }}>
                  {left > 0 ? `${fmt(left)} left to break even (incl. bank)` : `break-even reached (${fmtSigned(-left)} over, incl. bank)`}
                </div>
              )}
              {s.incomplete.length > 0 && (
                <div style={{ fontSize: "11px", color: COLORS.amber, marginTop: "4px" }}>{s.incomplete.length} day(s) without a departure time</div>
              )}
            </Row>
          );
        })}
      </div>
    </Page>
  );
}
