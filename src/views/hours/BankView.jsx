// Per-code bank + the opening balance, read-only (Claude edits settings.json
// on request). See ARCHITECTURE.md §7 ("Hours 2.0").
import { COLORS } from "../../theme/colors.js";
import { weekLabel } from "../../lib/hours2/week.js";
import { isConfirmed, countsForBank, weekDelta } from "../../lib/hours2/bank.js";
import { Page, Header, Section, Row, Dot, fmtSigned, signColor } from "./ui.jsx";
import { bankNow, sumValues } from "./model.js";
import { codeLabel, codeColor, sortCodeIds } from "./codes.js";

export default function BankView({ store, go }) {
  const { settings, codes, projects, bookings } = store;
  const bank = bankNow(store);
  const total = sumValues(bank);
  const ids = sortCodeIds(Object.keys(bank).filter((k) => bank[k] !== 0), codes, projects);
  const history = Object.values(bookings)
    .filter((b) => isConfirmed(b) && countsForBank(b.weekStart, settings.opening))
    .sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1));

  return (
    <Page>
      <Header title="~/hours/bank" sub="per booking code" />
      <Section label="total">
        <div style={{ fontSize: "26px", fontWeight: 600, color: signColor(total) }}>{fmtSigned(total)}</div>
      </Section>
      <Section label="per code">
        {ids.length === 0 && <div style={{ fontSize: "12px", color: COLORS.dim }}>// all codes at zero</div>}
        {ids.map((id) => (
          <div key={id} style={{ display: "flex", alignItems: "center", gap: "10px", padding: "5px 0" }}>
            <Dot color={codeColor(id, codes, projects)} />
            <span style={{ flex: 1, fontSize: "12.5px" }}>{codeLabel(id, codes, projects)}</span>
            <span style={{ fontSize: "12.5px", fontWeight: 600, color: signColor(bank[id]) }}>{fmtSigned(bank[id])}</span>
          </div>
        ))}
      </Section>

      <Section label="opening balance">
        <div style={{ fontSize: "12px", color: COLORS.dim }}>
          {settings.opening
            ? `as of ${weekLabel(settings.opening.weekStart)} · ${fmtSigned(sumValues(settings.opening.perCode))} over ${Object.keys(settings.opening.perCode).length} code(s)`
            : "none set — ask Claude to set it in settings.json"}
        </div>
      </Section>

      {history.length > 0 && (
        <>
          <div style={{ padding: "14px 20px 6px", fontSize: "11px", color: COLORS.dim }}>booked weeks</div>
          {history.map((b) => {
            const delta = sumValues(weekDelta(b));
            return (
              <Row key={b.weekStart} onClick={() => go({ view: "week", weekStart: b.weekStart })}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12.5px" }}>
                  <span>{weekLabel(b.weekStart)}</span>
                  <span style={{ color: signColor(delta), fontWeight: 600 }}>{fmtSigned(delta)}</span>
                </div>
              </Row>
            );
          })}
        </>
      )}
    </Page>
  );
}
