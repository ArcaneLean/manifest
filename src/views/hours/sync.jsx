// Hours sync UI — the status line on the weeks screen and the sync screen
// (connect, status, conflicts). See ARCHITECTURE.md §6.2 ("Hours sync").
import { useState } from "react";
import { COLORS } from "../../theme/colors.js";
import { useHoursSync } from "../../hooks/useHoursSync.js";
import { requestSync, connectSync, disconnectSync, resolveConflict } from "../../lib/hoursSync/scheduler.js";
import { dayLabel, weekLabel } from "../../lib/hours2/week.js";
import { Page, Header, Section, primaryBtnStyle, secondaryBtnStyle, linkStyle, disabledStyle, timeInputStyle } from "./ui.jsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.jsx";

function ago(ts, now = Date.now()) {
  if (!ts) return "never";
  const min = Math.round((now - ts) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

function statusText(s) {
  if (!s.config) return { text: "off", color: COLORS.dim };
  if (s.state === "syncing") return { text: "syncing…", color: COLORS.dim };
  if (s.state === "offline") return { text: `offline${s.dirty ? " · changes waiting" : ""}`, color: COLORS.amber };
  if (s.state === "error") return { text: "error — tap for details", color: COLORS.danger };
  const problems = (s.lastResult?.invalid?.length || 0) + (s.conflicts?.length || 0);
  if (problems) return { text: `synced ${ago(s.lastSyncAt)} · ${problems} to check`, color: COLORS.amber };
  return { text: `synced ${ago(s.lastSyncAt)}${s.dirty ? " · changes waiting" : ""}`, color: COLORS.dim };
}

export function SyncStatusLine({ onOpen }) {
  const s = useHoursSync();
  if (!s.available) return null;
  const { text, color } = statusText(s);
  return (
    <div onClick={onOpen} style={{ padding: "8px 20px", fontSize: "11px", color, borderBottom: `1px solid ${COLORS.border}`, cursor: "pointer", display: "flex", justifyContent: "space-between" }}>
      <span>sync: {s.config ? text : "off — keep Hours in a GitLab project"}</span>
      <span style={{ color: COLORS.dim }}>→</span>
    </div>
  );
}

function recordLabel(c) {
  if (c.store === "worklog") return dayLabel(c.key);
  if (c.store === "bookings") return `booking ${weekLabel(c.key)}`;
  if (c.store === "bookingcodes") return `code ${c.local?.name || c.key}`;
  if (c.store === "projects") return `project ${c.local?.name || c.key}`;
  return "settings";
}

const inputStyle = { ...timeInputStyle, width: "100%", boxSizing: "border-box", fontSize: "12.5px", marginTop: "4px" };

function ConnectForm({ initial, onDone }) {
  const [project, setProject] = useState(initial?.project || "");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = project.trim() && token.trim() && !busy;
  return (
    <Section label="connect">
      <div style={{ fontSize: "11.5px", color: COLORS.dim, lineHeight: 1.5, marginBottom: "12px" }}>
        Keeps Hours in a private gitlab.com project, so Claude on the work laptop can read it and write the day's
        timeline into it. The first sync uploads this device's Hours; where the project already has a record, the
        project's version wins.
      </div>
      <label style={{ fontSize: "11px", color: COLORS.dim }}>
        project (owner/name)
        <input value={project} onChange={(e) => setProject(e.target.value)} placeholder="you/manifest-data" style={inputStyle} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </label>
      <div style={{ height: "10px" }} />
      <label style={{ fontSize: "11px", color: COLORS.dim }}>
        access token (api scope)
        <input value={token} onChange={(e) => setToken(e.target.value)} type="password" placeholder="glpat-…" style={inputStyle} autoComplete="off" />
      </label>
      <div style={{ fontSize: "10.5px", color: COLORS.dim, marginTop: "6px", lineHeight: 1.5 }}>
        Stored on this device only, never in backups.
      </div>
      <div style={{ marginTop: "14px" }}>
        <button
          disabled={!ready}
          style={disabledStyle(primaryBtnStyle, !ready)}
          onClick={async () => {
            setBusy(true);
            await connectSync({ project, token });
            setBusy(false);
            onDone?.();
          }}
        >
          {busy ? "connecting…" : "connect & sync"}
        </button>
      </div>
    </Section>
  );
}

export default function SyncView() {
  const s = useHoursSync();
  const [confirmOff, setConfirmOff] = useState(false);
  const [reconnect, setReconnect] = useState(false);

  if (!s.available)
    return (
      <Page>
        <Header title="~/hours/sync" sub="not available in PR previews" />
        <Section>
          <div style={{ fontSize: "12px", color: COLORS.dim }}>Previews never sync, so a test build can't touch the real Hours data.</div>
        </Section>
      </Page>
    );

  const connected = !!s.config && !reconnect;
  const { text, color } = statusText(s);
  const invalid = s.lastResult?.invalid || [];

  return (
    <Page>
      <Header title="~/hours/sync" sub={connected ? s.config.project : "not connected"} />
      {!connected && <ConnectForm initial={s.config} onDone={() => setReconnect(false)} />}
      {connected && (
        <>
          <Section label="status" right={<span onClick={() => requestSync()} style={linkStyle}>sync now</span>}>
            <div style={{ fontSize: "13px", color }}>{text}</div>
            {s.error && <div style={{ fontSize: "12px", color: COLORS.danger, marginTop: "8px", lineHeight: 1.5 }}>{s.error}</div>}
            {s.lastResult && (s.lastResult.pulled > 0 || s.lastResult.pushed.length > 0) && (
              <div style={{ fontSize: "11px", color: COLORS.dim, marginTop: "8px" }}>
                last sync: {s.lastResult.pulled} record{s.lastResult.pulled === 1 ? "" : "s"} in, {s.lastResult.pushed.length} file{s.lastResult.pushed.length === 1 ? "" : "s"} out
              </div>
            )}
          </Section>

          {invalid.length > 0 && (
            <Section label={`refused from the project · ${invalid.length}`}>
              <div style={{ fontSize: "11px", color: COLORS.dim, marginBottom: "8px", lineHeight: 1.5 }}>
                Not stored here, and not overwritten there — fix them in the project (or ask Claude to).
              </div>
              {invalid.map((v, i) => (
                <div key={i} style={{ fontSize: "12px", marginBottom: "6px", lineHeight: 1.4 }}>
                  <span style={{ color: COLORS.amber }}>{v.key ? dayLabelSafe(v.key) : v.path}</span> <span style={{ color: COLORS.dim }}>{v.error}</span>
                </div>
              ))}
            </Section>
          )}

          {s.conflicts.length > 0 && (
            <Section label={`changed on both sides · ${s.conflicts.length}`}>
              <div style={{ fontSize: "11px", color: COLORS.dim, marginBottom: "10px", lineHeight: 1.5 }}>
                The project's version was kept. "use mine" puts this device's version back (and syncs it).
              </div>
              {s.conflicts.map((c) => (
                <div key={c.id} style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px", fontSize: "12.5px" }}>
                  <span style={{ flex: 1 }}>
                    {recordLabel(c)} <span style={{ fontSize: "11px", color: COLORS.dim }}>{new Date(c.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                  </span>
                  <span onClick={() => resolveConflict(c.id, true)} style={linkStyle}>use mine</span>
                  <span onClick={() => resolveConflict(c.id, false)} style={linkStyle}>dismiss</span>
                </div>
              ))}
            </Section>
          )}

          <Section>
            <div style={{ display: "flex", gap: "8px" }}>
              <button style={secondaryBtnStyle} onClick={() => setReconnect(true)}>change token</button>
              <button style={secondaryBtnStyle} onClick={() => setConfirmOff(true)}>disconnect</button>
            </div>
          </Section>
        </>
      )}
      {confirmOff && (
        <ConfirmDialog
          title="disconnect sync?"
          message="Stops syncing Hours with the project. Hours on this device stays as it is; the project keeps its copy."
          confirmLabel="disconnect"
          onConfirm={async () => {
            setConfirmOff(false);
            await disconnectSync();
          }}
          onCancel={() => setConfirmOff(false)}
        />
      )}
    </Page>
  );
}

function dayLabelSafe(key) {
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? dayLabel(key) : key;
}
