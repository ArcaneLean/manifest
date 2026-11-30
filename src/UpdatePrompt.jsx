import { useRegisterSW } from "virtual:pwa-register/react";
import { COLORS } from "./theme/colors.js";

// Per ARCHITECTURE.md §2: the service worker detects new deployed assets
// and prompts a refresh — no separate release/versioning step needed.
//
// The browser only checks for a new worker on navigation, and an installed
// app on Android (PWA or the android/ wrapper) can sit in the background for
// days without one. So also check whenever the app comes back to the
// foreground, and hourly while it stays open.
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

let checking = false; // UpdatePrompt can remount (App renders it in two places) — set up once

function checkPeriodically(registration) {
  if (!registration || checking) return;
  checking = true;
  const check = () => {
    if (navigator.onLine) registration.update().catch(() => {});
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
  setInterval(check, UPDATE_CHECK_INTERVAL_MS);
}

export function UpdatePrompt() {
  const { needRefresh, updateServiceWorker } = useRegisterSW({
    onRegisteredSW: (_swUrl, registration) => checkPeriodically(registration),
  });
  const [refreshNeeded] = needRefresh;

  if (!refreshNeeded) return null;

  return (
    <div
      style={{
        position: "fixed",
        left: "50%",
        bottom: "16px",
        transform: "translateX(-50%)",
        zIndex: 50,
        display: "flex",
        alignItems: "center",
        gap: "12px",
        padding: "10px 14px",
        borderRadius: "8px",
        border: `1px solid ${COLORS.borderBright}`,
        background: COLORS.panel,
        color: COLORS.text,
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: "12.5px",
        boxShadow: "0 4px 16px rgba(0,0,0,0.5)",
      }}
    >
      <span>update available</span>
      <button
        onClick={() => updateServiceWorker(true)}
        style={{
          background: COLORS.amber,
          border: "none",
          color: COLORS.bg,
          fontFamily: "inherit",
          fontSize: "inherit",
          fontWeight: 600,
          padding: "5px 10px",
          borderRadius: "5px",
          cursor: "pointer",
        }}
      >
        reload
      </button>
    </div>
  );
}
