// Local-file export / import of the whole dataset — the snapshot format is
// backupSnapshot.js's. See ARCHITECTURE.md §7 ("Backups").
import { buildBackupSnapshot } from "./backupSnapshot.js";
import { saveTextFile, copyText } from "./saveFile.js";

function backupFilename(snapshot) {
  return `manifest-backup-${new Date(snapshot.exportedAt).toISOString().slice(0, 10)}.json`;
}

// Resolves false if the user cancelled the (Android wrapper's) save picker.
export async function downloadBackupFile() {
  const snapshot = await buildBackupSnapshot();
  return saveTextFile(backupFilename(snapshot), JSON.stringify(snapshot));
}

export async function copyBackupToClipboard() {
  const snapshot = await buildBackupSnapshot();
  const text = JSON.stringify(snapshot);
  await copyText(text);
  return text.length;
}

export async function readBackupFile(file) {
  return parseBackupText(await file.text());
}

export function parseBackupText(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("that isn't valid JSON");
  }
}
