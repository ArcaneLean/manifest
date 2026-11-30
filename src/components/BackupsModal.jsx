import { useRef, useState } from "react";
import { X, Download, Upload, Copy, ClipboardPaste } from "lucide-react";
import { COLORS } from "../theme/colors.js";
import { ConfirmDialog } from "./ConfirmDialog.jsx";
import { downloadBackupFile, copyBackupToClipboard, readBackupFile, parseBackupText } from "../lib/backupFile.js";
import { summarizeSnapshot, restoreBackupSnapshot } from "../lib/backupSnapshot.js";

// Export + restore for the local dataset — see ARCHITECTURE.md §7
// ("Backups"). Restore is always manual and whole-dataset: pick a snapshot
// (a file, or JSON pasted in), review its record counts, confirm, then the
// page reloads onto the restored data.
//
// Copy / paste exist for WebView wrappers that can't download or pick files
// (saveFile.js); the clipboard works there regardless. (Drive backup used
// to live here too — archived, see §7.)
export function BackupsModal({ onClose }) {
  const [busy, setBusy] = useState(null); // null | "export" | "copy" | "file" | "paste" | "restore"
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [pending, setPending] = useState(null); // { snapshot, source, summary }
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const fileInputRef = useRef(null);

  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(null);
    }
  };

  const stage = async (snapshot, source) => {
    const summary = await summarizeSnapshot(snapshot);
    setPending({ snapshot, source, summary });
  };

  const exportFile = () =>
    run("export", async () => {
      if (await downloadBackupFile()) setNote("$ exported backup file");
    });

  const copyBackup = () =>
    run("copy", async () => {
      const chars = await copyBackupToClipboard();
      setNote(`$ copied backup to clipboard · ${Math.round(chars / 1024)} kb`);
    });

  const pickLocalFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file after an error
    if (!file) return;
    run("file", async () => stage(await readBackupFile(file), `file · ${file.name}`));
  };

  const loadPasted = () => run("paste", async () => stage(parseBackupText(pasted.trim()), "pasted json"));

  const confirmRestore = () =>
    run("restore", async () => {
      await restoreBackupSnapshot(pending.snapshot);
      window.location.reload();
    });

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 100 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: "420px",
          maxHeight: "70vh",
          overflowY: "auto",
          background: COLORS.panel,
          border: `1px solid ${COLORS.borderBright}`,
          borderBottom: "none",
          borderTopLeftRadius: "10px",
          borderTopRightRadius: "10px",
          padding: "18px 20px 22px",
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px" }}>
          <span style={sectionLabel}>backups</span>
          <span onClick={onClose} style={{ cursor: "pointer" }}>
            <X size={16} color={COLORS.dim} />
          </span>
        </div>

        <div style={{ display: "flex", gap: "10px", marginBottom: "10px" }}>
          <button onClick={exportFile} disabled={!!busy} style={actionButton}>
            <Download size={13} color={COLORS.amber} /> export to file
          </button>
          <button onClick={() => fileInputRef.current?.click()} disabled={!!busy} style={actionButton}>
            <Upload size={13} color={COLORS.amber} /> restore from file
          </button>
          <input ref={fileInputRef} type="file" accept="application/json,.json" onChange={pickLocalFile} style={{ display: "none" }} />
        </div>
        <div style={{ display: "flex", gap: "10px", marginBottom: "6px" }}>
          <button onClick={copyBackup} disabled={!!busy} style={actionButton}>
            <Copy size={13} color={COLORS.amber} /> copy to clipboard
          </button>
          <button onClick={() => setPasting((p) => !p)} disabled={!!busy} style={actionButton}>
            <ClipboardPaste size={13} color={COLORS.amber} /> paste to restore
          </button>
        </div>

        {pasting && (
          <div style={{ marginTop: "10px" }}>
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder="paste backup json here"
              rows={5}
              style={{
                width: "100%",
                boxSizing: "border-box",
                background: COLORS.bg,
                border: `1px solid ${COLORS.border}`,
                borderRadius: "6px",
                color: COLORS.text,
                fontFamily: "'IBM Plex Mono', monospace",
                fontSize: "11.5px",
                padding: "8px",
                resize: "vertical",
              }}
            />
            <button onClick={loadPasted} disabled={!!busy || !pasted.trim()} style={{ ...actionButton, width: "100%", marginTop: "6px" }}>
              review pasted backup
            </button>
          </div>
        )}

        {note && <div style={{ ...hint, color: COLORS.sage }}>{note}</div>}
        {error && <div style={{ ...hint, color: "#c47b8b", marginTop: "12px" }}>! {error}</div>}
      </div>

      {pending && (
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog
            title="replace local data?"
            message={
              <>
                <div style={{ marginBottom: "8px" }}>{pending.source}</div>
                {pending.summary.map(({ store, count }) => (
                  <div key={store}>
                    {store}: {count}
                  </div>
                ))}
                <div style={{ marginTop: "8px" }}>
                  everything in these stores on this device is replaced — back up or export first if it has anything you want to keep.
                </div>
              </>
            }
            confirmLabel={busy === "restore" ? "restoring…" : "restore"}
            onConfirm={busy ? () => {} : confirmRestore}
            onCancel={() => setPending(null)}
          />
        </div>
      )}
    </div>
  );
}

const sectionLabel = { fontSize: "11px", color: COLORS.dim, letterSpacing: "1px", textTransform: "uppercase" };

const hint = { fontSize: "12.5px", color: COLORS.dim, padding: "8px 0" };

const actionButton = {
  flex: 1,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "6px",
  background: "none",
  border: `1px solid ${COLORS.border}`,
  color: COLORS.text,
  fontFamily: "'IBM Plex Mono', monospace",
  fontSize: "12px",
  padding: "8px 10px",
  borderRadius: "6px",
  cursor: "pointer",
};
