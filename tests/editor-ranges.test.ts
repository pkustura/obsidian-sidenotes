import { describe, it, expect } from "vitest";
import { parseSidenotes } from "../src/parse";
import { definitionLabelRanges, definitionLineRanges, hiddenRefRanges } from "../src/editor-ranges";

const src = "Alpha[^~x] beta^[~inline] gamma[^~x].\n\n[^~x]: The note.\n";
//           0    5    10        20   25    31   36
const notes = parseSidenotes(src, { main: "~", left: "", right: "" });
const refX1 = { from: 5, to: 10 };
const inline = { from: 15, to: 25 };
const refX2 = { from: 31, to: 36 };
const caret = (p: number) => [{ from: p, to: p }];

describe("hiddenRefRanges", () => {
  it("sanity: offsets match the source", () => {
    expect(src.slice(refX1.from, refX1.to)).toBe("[^~x]");
    expect(src.slice(inline.from, inline.to)).toBe("^[~inline]");
    expect(src.slice(refX2.from, refX2.to)).toBe("[^~x]");
  });

  it("hides every ref when the selection is elsewhere", () => {
    expect(hiddenRefRanges(notes, caret(0))).toEqual([
      { ...refX1, id: "1", number: 1 },
      { ...inline, id: "2", number: 2 },
      { ...refX2, id: "1", number: 1 },
    ]);
  });

  it("reveals a ref when the cursor is at its start, end, or inside it", () => {
    for (const p of [inline.from, inline.to, inline.from + 3]) {
      expect(hiddenRefRanges(notes, caret(p)).map((r) => r.from)).toEqual([refX1.from, refX2.from]);
    }
  });

  it("reveals a ref overlapped by a selection range", () => {
    expect(hiddenRefRanges(notes, [{ from: 0, to: 7 }]).map((r) => r.from)).toEqual([inline.from, refX2.from]);
  });

  it("reveals only the touched ref of a note with two refs", () => {
    expect(hiddenRefRanges(notes, caret(refX2.from + 1)).map((r) => r.from)).toEqual([refX1.from, inline.from]);
  });
});

describe("definitionLineRanges", () => {
  it("returns definition spans for reference notes only", () => {
    const defs = definitionLineRanges(notes);
    expect(defs).toHaveLength(1);
    expect(src.slice(defs[0].from, defs[0].to)).toBe("[^~x]: The note.");
  });
});

describe("definitionLabelRanges", () => {
  const s2 = "A[^~x] b.\n\n  [^~x]: The note.\n";
  const n2 = parseSidenotes(s2, { main: "~", left: "", right: "" });
  const label = { from: s2.indexOf("[^~x]:"), to: s2.indexOf("[^~x]:") + "[^~x]:".length };

  it("covers the [^~label]: prefix, not the indent or the text", () => {
    expect(definitionLabelRanges(n2, (f, t) => s2.slice(f, t), caret(0))).toEqual([{ ...label, id: "1", number: 1 }]);
    expect(s2.slice(label.from, label.to)).toBe("[^~x]:");
  });

  it("is revealed when the selection touches it", () => {
    expect(definitionLabelRanges(n2, (f, t) => s2.slice(f, t), caret(label.to))).toEqual([]);
    expect(definitionLabelRanges(n2, (f, t) => s2.slice(f, t), caret(label.to + 2))).toHaveLength(1);
  });

  it("skips inline notes", () => {
    expect(definitionLabelRanges(parseSidenotes("a^[~x]\n", { main: "~", left: "", right: "" }), (f, t) => "a^[~x]\n".slice(f, t), caret(0))).toEqual([]);
  });
});
