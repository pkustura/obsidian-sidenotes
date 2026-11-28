import { describe, it, expect } from "vitest";
import { parseSidenotes } from "../src/parse";
import { contentToSource, minimalChange, noteContentRange, noteEdit, noteText, findEditedNote } from "../src/edit-note";

const apply = (src: string, r: { from: number; to: number }, insert: string) => src.slice(0, r.from) + insert + src.slice(r.to);

for (const marker of ["~", "sn-"]) {
  describe(`edit-note (marker ${JSON.stringify(marker)})`, () => {
    const one = `Text[^${marker}x] more.\n\n[^${marker}x]: The note.\n`;
    const multi = `Text[^${marker}x].\n\n[^${marker}x]: First line.\n    Second line.\n\n    Third para.\n\nAfter.\n`;
    const inline = `Text^[${marker}inline text] more.\n`;

    it("covers exactly the text after the def marker on a one-line def", () => {
      const [n] = parseSidenotes(one, marker);
      const r = noteContentRange(n, one, marker);
      expect(one.slice(r.from, r.to)).toBe("The note.");
    });

    it("covers continuation lines of a multi-line def", () => {
      const [n] = parseSidenotes(multi, marker);
      const r = noteContentRange(n, multi, marker);
      expect(multi.slice(r.from, r.to)).toBe("First line.\n    Second line.\n\n    Third para.");
    });

    it("covers the inner text of an inline note", () => {
      const [n] = parseSidenotes(inline, marker);
      const r = noteContentRange(n, inline, marker);
      expect(inline.slice(r.from, r.to)).toBe("inline text");
    });

    it("indents new lines for ref notes and flattens them for inline notes", () => {
      const [ref] = parseSidenotes(one, marker);
      const [inl] = parseSidenotes(inline, marker);
      expect(contentToSource(ref, "a\nb\n\nc\n\n")).toBe("a\n    b\n\n    c");
      expect(contentToSource(inl, "a\nb")).toBe("a b");
    });

    it("round-trips a ref note through the source", () => {
      for (const src of [one, multi]) {
        const [n] = parseSidenotes(src, marker);
        const next = apply(src, noteContentRange(n, src, marker), contentToSource(n, "new\ntext"));
        const [m] = parseSidenotes(next, marker);
        expect(m.content).toBe("new\ntext");
        if (src === multi) expect(next.endsWith("\n\nAfter.\n")).toBe(true);
      }
    });

    it("round-trips an inline note through the source", () => {
      const [n] = parseSidenotes(inline, marker);
      const next = apply(inline, noteContentRange(n, inline, marker), contentToSource(n, "changed"));
      expect(next).toBe(`Text^[${marker}changed] more.\n`);
    });

    it("handles an empty one-line def", () => {
      const src = `Text[^${marker}x].\n\n[^${marker}x]:\n`;
      const [n] = parseSidenotes(src, marker);
      const r = noteContentRange(n, src, marker);
      expect(r.from).toBe(r.to);
      const next = apply(src, r, " hello");
      expect(parseSidenotes(next, marker)[0].content).toBe("hello");
    });
  });
}

describe("minimalChange", () => {
  it("returns the smallest replaced span", () => {
    expect(minimalChange("hello world", "hello brave world")).toEqual({ from: 6, to: 6, insert: "brave " });
    expect(minimalChange("abc", "ac")).toEqual({ from: 1, to: 2, insert: "" });
    expect(minimalChange("same", "same")).toBeNull();
  });
  it("does not let prefix and suffix overlap on repeated characters", () => {
    expect(minimalChange("aa", "aaa")).toEqual({ from: 2, to: 2, insert: "a" });
  });
});

describe("noteEdit", () => {
  it("returns a minimal change inside the note's text", () => {
    const src = "Text[^~x].\n\n[^~x]: The note.\n";
    const [n] = parseSidenotes(src);
    const c = noteEdit(n, src, "~", "The long note.")!;
    expect(c).toEqual({ from: src.indexOf("note."), to: src.indexOf("note."), insert: "long " });
  });
  it("keeps a space after the colon of an empty def", () => {
    const src = "Text[^~x].\n\n[^~x]:\n";
    const [n] = parseSidenotes(src);
    const c = noteEdit(n, src, "~", "hi")!;
    expect(apply(src, c, c.insert)).toBe("Text[^~x].\n\n[^~x]: hi\n");
  });
  it("returns null when nothing changed", () => {
    const src = "Text^[~same] x\n";
    expect(noteEdit(parseSidenotes(src)[0], src, "~", "same")).toBeNull();
  });
});

describe("inline bracket escaping", () => {
  const src = "Text^[~a] x\n";
  const [inl] = parseSidenotes(src);
  it("escapes only unbalanced brackets", () => {
    expect(contentToSource(inl, "see [[link]] and ] or [")).toBe("see [[link]] and \\] or \\[");
    expect(contentToSource(inl, "already \\] escaped")).toBe("already \\] escaped");
  });
  it("round-trips a lone bracket through the source", () => {
    const next = apply(src, noteContentRange(inl, src, "~"), contentToSource(inl, "a ] b"));
    const [m] = parseSidenotes(next);
    expect(m.kind).toBe("inline");
    expect(noteText(m)).toBe("a ] b");
    expect(next.endsWith("] x\n")).toBe(true);
  });
  it("noteText leaves ref notes alone", () => {
    const s = "T[^~x]\n\n[^~x]: a \\] b\n";
    expect(noteText(parseSidenotes(s)[0])).toBe("a \\] b");
  });
});

describe("findEditedNote", () => {
  it("follows a ref note by label when an earlier note is removed (ids shift)", () => {
    const before = "A[^~a] B[^~b] C[^~c]\n\n[^~a]: aa\n[^~b]: bb\n[^~c]: cc\n";
    const b = parseSidenotes(before).find((n) => n.label === "b")!;
    expect(b.id).toBe("2");
    const after = parseSidenotes(before.replace("A[^~a] ", "A "));
    const found = findEditedNote(after, "ref", "b", null)!;
    expect(found.content).toBe("bb");
    expect(found.id).toBe("1");
    expect(after.find((n) => n.id === "2")!.label).toBe("c"); // what a positional id would have hit
  });
  it("follows an inline note by position and returns null when it is gone", () => {
    const src = "x^[~one] y^[~two]\n";
    const pos = src.indexOf("^[~two]");
    expect(findEditedNote(parseSidenotes(src), "inline", null, pos)!.content).toBe("two");
    expect(findEditedNote(parseSidenotes(src), "inline", null, null)).toBeNull();
    expect(findEditedNote(parseSidenotes("x^[~one]\n"), "ref", "zz", null)).toBeNull();
  });
});
