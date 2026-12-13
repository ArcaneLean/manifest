import { describe, it, expect } from "vitest";
import { parseNote, setCheck, lineAt, progress, currentItem, leadingTime, inlineTokens } from "./note.js";

const NOTE = `# Mon 14 Dec: office day, by car

By car (to confirm with wife). Arrive at 08:30.
Sleep: in bed 22:45, wake 07:00.

## The day
- 07:00 wake, 08:00 out the door
- [ ] 09:30 call Centraal Beheer about the Chalet insurance (30–60m, they're open
  08:00–18:00 on workdays) <!-- task:88867093-b765-45ce-837a-f5f902d4b23d -->
- 12:00 lunch
- [x] 15:30–16:30 Stuurgroep DWH fase 2
  - [ ] bring the **slides**
- [ ] ~21:15 start the accounting

| when | what |
|---|---|
| 17:30 | dinner |

> grandma is waiting
---
## How it went
(to fill in)
`;

describe("parseNote", () => {
  const { title, blocks } = parseNote(NOTE);
  const items = blocks.filter((b) => b.type === "item");

  it("takes the first # heading as the title and keeps the rest", () => {
    expect(title).toBe("Mon 14 Dec: office day, by car");
    expect(blocks[0]).toEqual({ type: "para", lines: ["By car (to confirm with wife). Arrive at 08:30.", "Sleep: in bed 22:45, wake 07:00."] });
    expect(blocks.filter((b) => b.type === "heading").map((h) => h.text)).toEqual(["The day", "How it went"]);
    expect(blocks.some((b) => b.type === "hr")).toBe(true);
    expect(blocks.find((b) => b.type === "quote").lines).toEqual(["grandma is waiting"]);
    expect(blocks.find((b) => b.type === "table").rows).toEqual([["when", "what"], ["17:30", "dinner"]]);
  });

  it("reads items: checkbox, wrapped lines, times, linked task, nesting", () => {
    expect(items.map((i) => i.check)).toEqual([null, false, null, true, false, false]);
    const call = items[1];
    expect(call.line).toBe(7);
    expect(call.time).toEqual({ label: "09:30", start: 570, end: null });
    expect(call.text).toBe("call Centraal Beheer about the Chalet insurance (30–60m, they're open 08:00–18:00 on workdays)");
    expect(call.taskId).toBe("88867093-b765-45ce-837a-f5f902d4b23d");
    expect(items[0].text).toBe("wake, 08:00 out the door");
    expect(items[3].time).toEqual({ label: "15:30–16:30", start: 930, end: 990 });
    expect(items.map((i) => i.depth)).toEqual([0, 0, 0, 0, 1, 0]);
    expect(items[5].time.label).toBe("~21:15");
  });

  it("counts checkboxes and finds the item of the hour", () => {
    expect(progress(blocks)).toEqual({ done: 1, total: 4 });
    expect(currentItem(blocks, 6 * 60)).toBe(null);
    expect(currentItem(blocks, 10 * 60).text).toMatch(/^call Centraal/);
    expect(currentItem(blocks, 16 * 60).time.label).toBe("15:30–16:30");
  });

  it("copes with notes without any structure", () => {
    expect(parseNote("")).toEqual({ title: null, blocks: [] });
    expect(parseNote("just a line").blocks).toEqual([{ type: "para", lines: ["just a line"] }]);
    expect(parseNote("1. first\n2) [ ] second").blocks.map((b) => [b.ordered, b.check, b.text])).toEqual([[true, null, "first"], [true, false, "second"]]);
  });
});

describe("setCheck", () => {
  it("changes only the box of that line", () => {
    const out = setCheck(NOTE, 7, true, lineAt(NOTE, 7));
    expect(out.split("\n")[7]).toBe("- [x] 09:30 call Centraal Beheer about the Chalet insurance (30–60m, they're open");
    expect(out.replace("- [x] 09:30", "- [ ] 09:30")).toBe(NOTE);
    expect(setCheck(out, 7, false)).toBe(NOTE);
  });

  it("finds the line again when the note moved, and refuses non-checkboxes", () => {
    const expected = lineAt(NOTE, 7);
    const moved = `extra line\n${NOTE}`;
    expect(setCheck(moved, 7, true, expected).split("\n")[8]).toMatch(/^- \[x\] 09:30/);
    expect(setCheck(NOTE.replace(expected, "- [ ] something else"), 7, true, expected)).toBe(null);
    expect(setCheck(NOTE, 6, true)).toBe(null);
  });

  it("keeps CRLF line endings", () => {
    expect(setCheck("- [ ] a\r\n- [ ] b", 1, true)).toBe("- [ ] a\r\n- [x] b");
  });
});

describe("leadingTime / inlineTokens", () => {
  it("reads times only at the start", () => {
    expect(leadingTime("9.30 - 10.00: call")).toEqual({ label: "09:30–10:00", start: 570, end: 600, rest: "call" });
    expect(leadingTime("30–60m call")).toBe(null);
    expect(leadingTime("12:00")).toMatchObject({ label: "12:00", rest: "" });
    expect(leadingTime("2026-12-14 is monday")).toBe(null);
  });
  it("splits bold, italic, code, strike and links", () => {
    expect(inlineTokens("a **b** *c* `d` ~~e~~ [f](https://x.y) snake_case_word")).toEqual([
      { t: "text", v: "a " },
      { t: "b", v: "b" },
      { t: "text", v: " " },
      { t: "i", v: "c" },
      { t: "text", v: " " },
      { t: "code", v: "d" },
      { t: "text", v: " " },
      { t: "s", v: "e" },
      { t: "text", v: " " },
      { t: "link", v: "f", href: "https://x.y" },
      { t: "text", v: " snake_case_word" },
    ]);
  });
});
