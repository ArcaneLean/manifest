import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import "./index.css";
import { startHoursSync } from "./lib/hoursSync/scheduler.js";

// Hours sync with the GitLab data project runs app-wide, not only while the
// Hours app is open (ARCHITECTURE.md §6.2).
startHoursSync();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
