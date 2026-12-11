import { useEffect, useState } from "react";
import { listTags, putTag, deleteTag } from "../lib/tagsRepo.js";
import { onStoresChanged } from "../lib/sync/events.js";

export function useTags() {
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);

  // Reloads when a sync pulls tag changes in (ARCHITECTURE.md §6.2).
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      listTags().then((loaded) => {
        if (!cancelled) {
          setTags(loaded);
          setLoading(false);
        }
      });
    load();
    const off = onStoresChanged(["tags"], load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const addTag = ({ name, color }) => {
    const tag = { id: crypto.randomUUID(), name, color };
    setTags((prev) => [...prev, tag]);
    putTag(tag);
    return tag;
  };

  const updateTag = (id, { name, color }) => {
    setTags((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, name, color } : t));
      const updated = next.find((t) => t.id === id);
      if (updated) putTag(updated);
      return next;
    });
  };

  const removeTag = (id) => {
    setTags((prev) => prev.filter((t) => t.id !== id));
    deleteTag(id);
  };

  return { tags, loading, addTag, updateTag, removeTag };
}
