// One day's note in the Planner app — see ARCHITECTURE.md §7 ("Planner").
// Shows Claude's free-form markdown plan and ticks its checkboxes; a tick on
// a line linked to a task (<!-- task:<id> -->) completes that task too.
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { COLORS, withAlpha } from "../../theme/colors.js";
import { parseNote, progress, currentItem, inlineTokens, lineAt, blankNote } from "../../lib/planner/note.js";
import { addDays, parseISODate, toISO } from "../../lib/dateUtils.js";
import { Page, Header, MONO, primaryBtnStyle, secondaryBtnStyle } from "../hours/ui.jsx";
import { SyncStatusLine } from "../SyncView.jsx";
import { dayTitle, titleRest } from "./format.js";

export function Inline({ text }) {
  return inlineTokens(text).map((tok, i) => {
    if (tok.t === "b") return <b key={i} style={{ fontWeight: 600 }}>{tok.v}</b>;
    if (tok.t === "i") return <i key={i}>{tok.v}</i>;
    if (tok.t === "s") return <s key={i} style={{ color: COLORS.dim }}>{tok.v}</s>;
    if (tok.t === "code") return <code key={i} style={{ background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: "3px", padding: "0 3px", fontSize: "0.95em" }}>{tok.v}</code>;
    if (tok.t === "link")
      return (
        <a key={i} href={tok.href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: COLORS.amber }}>
          {tok.v}
        </a>
      );
    return <span key={i}>{tok.v}</span>;
  });
}

const iconBtn = { background: "none", border: `1px solid ${COLORS.border}`, borderRadius: "6px", width: "30px", height: "30px", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 };

function Item({ item, current, task, onTick }) {
  const checkable = item.check !== null;
  const done = item.check === true;
  return (
    <div
      onClick={checkable ? () => onTick(item, !done) : undefined}
      style={{
        display: "flex",
        gap: "10px",
        alignItems: "flex-start",
        padding: "7px 20px 7px 17px",
        paddingLeft: `${17 + item.depth * 18}px`,
        borderLeft: `3px solid ${current ? COLORS.amber : "transparent"}`,
        background: current ? withAlpha(COLORS.amber, 0.06) : "transparent",
        cursor: checkable ? "pointer" : "default",
        userSelect: checkable ? "none" : "auto",
        fontSize: "13.5px",
        lineHeight: 1.45,
      }}
    >
      <span style={{ width: "26px", flexShrink: 0, color: done ? COLORS.amber : COLORS.dim }}>
        {checkable ? (done ? "[×]" : "[ ]") : item.ordered ? item.marker : " ·"}
      </span>
      {item.time && (
        <span style={{ flexShrink: 0, minWidth: "44px", color: current ? COLORS.amber : COLORS.dim, fontSize: "12.5px", paddingTop: "1px", whiteSpace: "nowrap" }}>
          {item.time.label.replace(/–.*/, "")}
          {item.time.end != null && <div style={{ fontSize: "10.5px" }}>–{item.time.label.split("–")[1]}</div>}
        </span>
      )}
      <span style={{ flex: 1, minWidth: 0, color: done ? COLORS.dim : COLORS.text, textDecoration: done ? "line-through" : "none", textDecorationColor: COLORS.dim, overflowWrap: "anywhere" }}>
        <Inline text={item.text} />
        {task && (
          <span style={{ marginLeft: "6px", fontSize: "10px", color: task.done ? COLORS.sage : COLORS.dim, border: `1px solid ${task.done ? COLORS.sage : COLORS.border}`, borderRadius: "4px", padding: "0 4px", textDecoration: "none", display: "inline-block" }}>
            task{task.done ? " ✓" : ""}
          </span>
        )}
      </span>
    </div>
  );
}

function Blocks({ blocks, current, tasksById, onTick }) {
  return blocks.map((b, i) => {
    if (b.type === "heading")
      return (
        <div key={i} style={{ padding: `${b.level <= 2 ? 18 : 12}px 20px 6px`, fontSize: b.level <= 2 ? "12px" : "11.5px", color: b.level <= 2 ? COLORS.amber : COLORS.text, letterSpacing: "0.5px", fontWeight: 600 }}>
          {b.level <= 2 ? "## " : ""}
          <Inline text={b.text} />
        </div>
      );
    if (b.type === "item") return <Item key={i} item={b} current={b === current} task={b.taskId ? tasksById[b.taskId] : null} onTick={onTick} />;
    if (b.type === "hr") return <div key={i} style={{ borderTop: `1px solid ${COLORS.border}`, margin: "12px 20px" }} />;
    if (b.type === "table")
      return (
        <div key={i} style={{ padding: "6px 20px", overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: "12px" }}>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((c, k) => (
                    <td key={k} style={{ padding: "3px 10px 3px 0", color: r === 0 ? COLORS.dim : COLORS.text, borderBottom: `1px solid ${COLORS.border}`, verticalAlign: "top" }}>
                      <Inline text={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    const quote = b.type === "quote";
    return (
      <div key={i} style={{ padding: "6px 20px", fontSize: "12.5px", lineHeight: 1.5, color: quote ? COLORS.dim : COLORS.text }}>
        <div style={quote ? { borderLeft: `2px solid ${COLORS.border}`, paddingLeft: "10px" } : undefined}>
          {b.lines.map((l, k) => (
            <div key={k}>
              <Inline text={l} />
            </div>
          ))}
        </div>
      </div>
    );
  });
}

function Editor({ initial, onSave, onCancel }) {
  const [text, setText] = useState(initial);
  return (
    <div style={{ padding: "14px 20px" }}>
      <div style={{ fontSize: "11px", color: COLORS.dim, marginBottom: "8px", lineHeight: 1.5 }}>
        markdown · <span style={{ color: COLORS.text }}>- [ ] thing</span> is something to tick off; start a line with a time (09:30) to
        put it on the clock.
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus
        spellCheck={false}
        aria-label="day note"
        style={{
          width: "100%",
          boxSizing: "border-box",
          minHeight: "55vh",
          background: COLORS.panel,
          color: COLORS.text,
          border: `1px solid ${COLORS.border}`,
          borderRadius: "6px",
          padding: "10px",
          fontFamily: MONO,
          fontSize: "12.5px",
          lineHeight: 1.5,
          caretColor: COLORS.amber,
          resize: "vertical",
          outline: "none",
        }}
      />
      <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "10px" }}>
        <button onClick={onCancel} style={secondaryBtnStyle}>
          cancel
        </button>
        <button onClick={() => onSave(text)} style={primaryBtnStyle}>
          save
        </button>
      </div>
    </div>
  );
}

export default function DayView({ date, today, now, planner, tasks, onToggleTask, onDate, onOpenSync }) {
  const record = planner.days.find((d) => d.date === date) || null;
  const [editing, setEditing] = useState(false);
  const [lost, setLost] = useState(false);
  const note = useMemo(() => parseNote(record?.text || ""), [record?.text]);
  const tasksById = useMemo(() => Object.fromEntries(tasks.map((t) => [t.id, t])), [tasks]);
  const isToday = date === today;
  const current = isToday ? currentItem(note.blocks, now.getHours() * 60 + now.getMinutes()) : null;
  const { done, total } = progress(note.blocks);

  const onTick = async (item, checked) => {
    const ok = await planner.tick(date, item.line, checked, lineAt(record.text, item.line));
    setLost(!ok);
    // A linked task follows its line: ticked = done, unticked = open again.
    const task = ok && item.taskId ? tasksById[item.taskId] : null;
    if (task && task.done !== checked) onToggleTask(task.id);
  };

  const step = (n) => onDate(toISO(addDays(parseISODate(date), n)));
  const rest = titleRest(note.title, date);
  const sub = [rest ? dayTitle(date) : null, isToday ? "today" : null, total ? `${done}/${total} done` : null].filter(Boolean).join(" · ");

  return (
    <Page>
      <Header
        title={rest || dayTitle(date)}
        sub={sub}
        right={
          <div style={{ display: "flex", gap: "6px" }}>
            <button onClick={() => step(-1)} aria-label="previous day" style={iconBtn}>
              <ChevronLeft size={15} color={COLORS.dim} />
            </button>
            <button onClick={() => step(1)} aria-label="next day" style={iconBtn}>
              <ChevronRight size={15} color={COLORS.dim} />
            </button>
            {record && !editing && (
              <button onClick={() => setEditing(true)} aria-label="edit note" style={iconBtn}>
                <Pencil size={13} color={COLORS.dim} />
              </button>
            )}
          </div>
        }
      />
      <SyncStatusLine domain="planner" onOpen={onOpenSync} />
      {lost && (
        <div style={{ padding: "8px 20px", fontSize: "11.5px", color: COLORS.amber, borderBottom: `1px solid ${COLORS.border}` }}>
          That line changed in the meantime (a sync) — tap it again.
        </div>
      )}
      {editing ? (
        <Editor
          initial={record?.text || blankNote(dayTitle(date))}
          onCancel={() => setEditing(false)}
          onSave={async (text) => {
            await planner.save(date, text);
            setEditing(false);
          }}
        />
      ) : record ? (
        <div style={{ paddingBottom: "12px" }}>
          <Blocks blocks={note.blocks} current={current} tasksById={tasksById} onTick={onTick} />
        </div>
      ) : (
        <div style={{ padding: "28px 20px", fontSize: "12.5px", color: COLORS.dim, lineHeight: 1.6 }}>
          <div style={{ marginBottom: "14px" }}>No plan for this day yet. Plan it with Claude, or write one here.</div>
          <button onClick={() => setEditing(true)} style={secondaryBtnStyle}>
            write a plan
          </button>
          {!isToday && (
            <button onClick={() => onDate(today)} style={{ ...secondaryBtnStyle, marginLeft: "10px" }}>
              to today
            </button>
          )}
        </div>
      )}
    </Page>
  );
}
