// Projects and their booking codes, read-only — Claude edits codes.json and
// projects.json on request (hours/README.md in the data project). Shows each
// code's employer labels (e.g. 320 Vrijgestelde uren) and weekly maximum.
import { COLORS } from "../../theme/colors.js";
import { Page, Header, Section, Dot, Badge, fmt } from "./ui.jsx";

export default function CodesView({ store }) {
  const { projects, codes, projectsLoading } = store;
  const sorted = [...projects].sort((a, b) => !!a.archived - !!b.archived || (a.name || "").localeCompare(b.name || ""));
  const orphans = codes.filter((c) => !projects.some((p) => p.id === c.projectId));
  return (
    <Page>
      <Header title="~/hours/projects" sub="booking codes · ask Claude to change them" />
      {projectsLoading ? null : sorted.length === 0 ? (
        <Section label="none yet">
          <div style={{ fontSize: "12px", color: COLORS.dim }}>// no projects — ask Claude to add them to codes.json and projects.json</div>
        </Section>
      ) : (
        [...sorted, ...(orphans.length ? [{ id: null, name: "no project" }] : [])].map((p) => {
          const list = (p.id ? codes.filter((c) => c.projectId === p.id) : orphans).sort((a, b) => !!a.archived - !!b.archived || a.name.localeCompare(b.name));
          return (
            <Section
              key={p.id || "orphans"}
              label={
                <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                  <Dot color={p.color || COLORS.dim} /> {p.name}
                </span>
              }
              right={p.archived && <Badge>archived</Badge>}
              style={{ opacity: p.archived ? 0.55 : 1 }}
            >
              {list.length === 0 && <div style={{ fontSize: "11.5px", color: COLORS.dim }}>// no codes</div>}
              {list.map((c) => (
                <div key={c.id} style={{ padding: "4px 0", opacity: c.archived ? 0.55 : 1 }}>
                  <div style={{ display: "flex", gap: "8px", alignItems: "baseline", fontSize: "12.5px" }}>
                    <span style={{ flex: 1 }}>{c.name}</span>
                    {c.code && <span style={{ color: COLORS.dim, fontSize: "11.5px" }}>{c.code}</span>}
                    {c.archived && <Badge>archived</Badge>}
                  </div>
                  {(c.labels || []).map((l) => (
                    <div key={l.label} style={{ fontSize: "11px", color: COLORS.dim, paddingLeft: "12px", marginTop: "2px" }}>
                      label <span style={{ color: COLORS.amber }}>{l.label}</span>
                      {l.name ? ` ${l.name}` : ""}
                      {l.maxWeekMin ? ` · at most ${fmt(l.maxWeekMin)} a week` : ""}
                    </div>
                  ))}
                </div>
              ))}
            </Section>
          );
        })
      )}
    </Page>
  );
}
