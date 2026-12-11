import { useEffect, useState } from "react";
import { listTemplates, putTemplate, deleteTemplate } from "../lib/templatesRepo.js";
import { ensureAnchor, ensureAllAnchors } from "../lib/templateAnchors.js";
import { emitDataChanged, onStoresChanged } from "../lib/sync/events.js";

// A recurring template keeps exactly one open "anchor" task — see
// lib/templateAnchors.js. Creating one tells the task hooks to reload.
const anchor = (template) => ensureAnchor(template).then((t) => t && emitDataChanged(["tasks"]));

export function useTemplates() {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);

  // Reloads when a sync pulls template changes in (ARCHITECTURE.md §6.2).
  // The anchor check runs on the first load as a self-healing pass; after a
  // sync the scheduler runs it itself.
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      listTemplates().then((loaded) => {
        if (cancelled) return;
        setTemplates(loaded);
        setLoading(false);
      });
    load().then(() => !cancelled && ensureAllAnchors());
    const off = onStoresChanged(["templates"], load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const addTemplate = ({ text, urgent, important, recurring, tags: templateTags }) => {
    const template = {
      id: crypto.randomUUID(),
      text,
      urgent,
      important,
      recurring,
      tags: templateTags,
    };
    setTemplates((prev) => [...prev, template]);
    putTemplate(template);
    if (recurring) anchor(template);
  };

  const removeTemplate = (id) => {
    setTemplates((prev) => prev.filter((t) => t.id !== id));
    deleteTemplate(id);
  };

  // Reads `templates` (this hook's own state), not the setTemplates
  // updater's `prev`, so the side effects below run exactly once — see the
  // same note on useTasks.toggleTask.
  const updateTemplate = (id, updates) => {
    const current = templates.find((t) => t.id === id);
    if (!current) return;
    const updated = { ...current, ...updates };
    setTemplates((prev) => prev.map((t) => (t.id === id ? updated : t)));
    putTemplate(updated);
    if (updated.recurring) anchor(updated);
  };

  return { templates, loading, addTemplate, removeTemplate, updateTemplate };
}
