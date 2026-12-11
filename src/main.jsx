import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import "./index.css";
import { startSync } from "./lib/sync/scheduler.js";

// Sync with the GitLab data project (Hours, Task manager, Ledger) runs
// app-wide, not only while one of those apps is open (ARCHITECTURE.md §6.2).
startSync();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
