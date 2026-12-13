import { useEffect, useState } from "react";
import { CalendarCheck, CalendarDays } from "lucide-react";
import { usePersistentState } from "../hooks/usePersistentState.js";
import { usePlannerDays } from "../hooks/usePlannerDays.js";
import { useTasks } from "../hooks/useTasks.js";
import { useClock } from "../hooks/useClock.js";
import { toISO } from "../lib/dateUtils.js";
import DayView from "../views/planner/DayView.jsx";
import DaysView from "../views/planner/DaysView.jsx";
import { dayTitle } from "../views/planner/format.js";
import SyncView from "../views/SyncView.jsx";
import { Page, Header } from "../views/hours/ui.jsx";
import { NavBar } from "../components/NavBar.jsx";
import { TopBar } from "../components/TopBar.jsx";

const NAV_ITEMS = [
  { key: "day", label: "day", icon: CalendarCheck },
  { key: "days", label: "days", icon: CalendarDays },
];

// Planner — the days Claude and the owner planned, see ARCHITECTURE.md §7
// ("Planner"). Free-form markdown notes synced from planner/days/ in the
// GitLab data project; the app shows them and ticks their checkboxes.
export default function PlannerApp({ onHome }) {
  const [tab, setTab] = usePersistentState("manifest.planner.tab", "day");
  // null: follow today (also past midnight).
  const [date, setDate] = useState(null);
  const [sync, setSync] = useState(false);
  const now = useClock(30000);
  const today = toISO(now);
  const shown = date || today;
  const planner = usePlannerDays();
  const tasks = useTasks();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab, shown, sync]);

  const onBack = () => {
    if (sync) setSync(false);
    else if (tab === "day" && date && date !== today) setDate(null);
    else if (tab !== "day") setTab("day");
    else onHome();
  };
  const title = ["planner", sync ? "sync" : tab === "days" ? "days" : shown === today ? null : dayTitle(shown).toLowerCase()].filter(Boolean).join(" / ");

  let content;
  if (sync) content = <SyncView />;
  else if (planner.loading)
    content = (
      <Page>
        <Header title="~/planner" sub="loading…" />
      </Page>
    );
  else if (tab === "days")
    content = (
      <DaysView
        planner={planner}
        today={today}
        onOpenSync={() => setSync(true)}
        onOpen={(d) => {
          setDate(d === today ? null : d);
          setTab("day");
        }}
      />
    );
  else
    content = (
      <DayView
        key={shown}
        date={shown}
        today={today}
        now={now}
        planner={planner}
        tasks={tasks.tasks}
        onToggleTask={tasks.toggleTask}
        onDate={(d) => setDate(d === today ? null : d)}
        onOpenSync={() => setSync(true)}
      />
    );

  return (
    <>
      <TopBar title={title} onBack={onBack} />
      {content}
      <NavBar
        active={sync ? null : tab}
        onChange={(k) => {
          setSync(false);
          if (k === "day" && tab === "day") setDate(null);
          setTab(k);
        }}
        items={NAV_ITEMS}
      />
    </>
  );
}
