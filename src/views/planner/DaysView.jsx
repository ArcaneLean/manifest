// Every planned day, newest first — see ARCHITECTURE.md §7 ("Planner").
import { useMemo } from "react";
import { COLORS } from "../../theme/colors.js";
import { parseNote, progress } from "../../lib/planner/note.js";
import { Page, Header, Row } from "../hours/ui.jsx";
import { SyncStatusLine } from "../SyncView.jsx";
import { dayTitle, titleRest } from "./format.js";

export default function DaysView({ planner, today, onOpen, onOpenSync }) {
  const rows = useMemo(
    () =>
      planner.days.map((d) => {
        const note = parseNote(d.text);
        return { date: d.date, title: titleRest(note.title, d.date), ...progress(note.blocks) };
      }),
    [planner.days]
  );
  const upcoming = rows.filter((r) => r.date >= today).reverse();
  const past = rows.filter((r) => r.date < today);

  const list = (items) =>
    items.map((r) => (
      <Row key={r.date} onClick={() => onOpen(r.date)}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", fontSize: "13px" }}>
          <span style={{ color: r.date === today ? COLORS.amber : COLORS.text, fontWeight: 600 }}>
            {dayTitle(r.date)}
            {r.date === today ? " · today" : ""}
          </span>
          {r.total > 0 && <span style={{ fontSize: "11.5px", color: r.done === r.total ? COLORS.sage : COLORS.dim }}>{r.done}/{r.total}</span>}
        </div>
        {r.title && <div style={{ fontSize: "11.5px", color: COLORS.dim, marginTop: "3px" }}>{r.title}</div>}
      </Row>
    ));

  return (
    <Page>
      <Header title="~/planner" sub={`${rows.length} planned day${rows.length === 1 ? "" : "s"}`} />
      <SyncStatusLine domain="planner" onOpen={onOpenSync} />
      {!rows.length && (
        <div style={{ padding: "24px 20px", fontSize: "12.5px", color: COLORS.dim, lineHeight: 1.6 }}>
          No days yet. Claude writes them in the GitLab data project (planner/days/); switch Planner on in the sync screen to get them here.
        </div>
      )}
      {upcoming.length > 0 && <div style={{ padding: "14px 20px 4px", fontSize: "11px", color: COLORS.dim }}>today and ahead</div>}
      {list(upcoming)}
      {past.length > 0 && <div style={{ padding: "14px 20px 4px", fontSize: "11px", color: COLORS.dim }}>past</div>}
      {list(past)}
    </Page>
  );
}
