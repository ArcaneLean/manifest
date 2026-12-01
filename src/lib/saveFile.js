// Saving a generated file (backup / ledger export) from the page.
//
// In a normal browser this is the usual hidden `<a download>` on a blob URL.
// Inside an Android WebView that trick does nothing unless the host app
// handles it — which most generic wrappers (e.g. Native Alpha) don't. So:
//
//   - In the Manifest Android wrapper (android/, see ARCHITECTURE.md §7
//     "Android wrapper"), the app injects `window.ManifestNative`, and the
//     file is handed over to it; it opens Android's "save to…" picker.
//   - Everywhere else, the blob download as before.
//
// copyText is the escape hatch for any other WebView: the clipboard works
// there even when downloads don't, so the JSON can be pasted elsewhere.

let nextRequestId = 1;
const pending = new Map();

// Called by the wrapper once the picker closes: ok=false with an empty
// message means the user cancelled.
if (typeof window !== "undefined") {
  window.__manifestNativeSaveResult = (id, ok, message) => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(true);
    else if (!message) entry.resolve(false);
    else entry.reject(new Error(message));
  };
}

export function hasNativeBridge() {
  return typeof window !== "undefined" && typeof window.ManifestNative?.saveFile === "function";
}

// Resolves true once saved, false if the user cancelled the native picker
// (a browser download can't report either, so it always resolves true).
export function saveTextFile(filename, text, mimeType = "application/json") {
  if (hasNativeBridge()) {
    const id = nextRequestId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.ManifestNative.saveFile(id, filename, mimeType, text);
    });
  }
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return Promise.resolve(true);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Older WebViews / no clipboard permission — fall through.
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  if (!ok) throw new Error("couldn't copy to clipboard");
}
