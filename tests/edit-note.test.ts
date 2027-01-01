import { describe, it, expect } from "vitest";
import { parseSidenotes } from "../src/parse";
import { contentToSource, minimalChange, noteContentRange, noteEdit, noteText, findEditedNote } from "../src/edit-note";
import type { Markers } from "../src/parse";

const M = (main: string): Markers => ({ main, left: "", right: "" });

const apply = (src: string, r: { from: number; to: number }, insert: string) => src.slice(0, r.from) + insert + src.slice(r.to);

for (const marker of ["~", "sn-"]) {
  describe(`edit-note (marker ${JSON.stringify(marker)})`, () => {
    const one = `Text[^${marker}x] more.\n\n[^${marker}x]: The note.\n`;
    const multi = `Text[^${marker}x].\n\n[^${marker}x]: First line.\n    Second line.\n\n    Third para.\n\nAfter.\n`;
    const inline = `Text^[${marker}inline text] more.\n`;

    it("covers exactly the text after the def marker on a one-line def", () => {
      const [n] = parseSidenotes(one, M(marker));
      const r = noteContentRange(n, one);
      expect(one.slice(r.from, r.to)).toBe("The note.");
    });

    it("covers continuation lines of a multi-line def", () => {
      const [n] = parseSidenotes(multi, M(marker));
      const r = noteContentRange(n, multi);
      expect(multi.slice(r.from, r.to)).toBe("First line.\n    Second line.\n\n    Third para.");
    });

    it("covers the inner text of an inline note", () => {
      const [n] = parseSidenotes(inline, M(marker));
      const r = noteContentRange(n, inline);
      expect(inline.slice(r.from, r.to)).toBe("inline text");
    });

    it("indents new lines for ref notes and flattens them for inline notes", () => {
      const [ref] = parseSidenotes(one, M(marker));
      const [inl] = parseSidenotes(inline, M(marker));
      expect(contentToSource(ref, "a\nb\n\nc\n\n", M(marker))).toBe("a\n    b\n\n    c");
      expect(contentToSource(inl, "a\nb", M(marker))).toBe("a b");
    });

    it("round-trips a ref note through the source", () => {
      for (const src of [one, multi]) {
        const [n] = parseSidenotes(src, M(marker));
        const next = apply(src, noteContentRange(n, src), contentToSource(n, "new\ntext", M(marker)));
        const [m] = parseSidenotes(next, M(marker));
        expect(m.content).toBe("new\ntext");
        if (src === multi) expect(next.endsWith("\n\nAfter.\n")).toBe(true);
      }
    });

    it("round-trips an inline note through the source", () => {
      const [n] = parseSidenotes(inline, M(marker));
      const next = apply(inline, noteContentRange(n, inline), contentToSource(n, "changed", M(marker)));
      expect(next).toBe(`Text^[${marker}changed] more.\n`);
    });

    it("handles an empty one-line def", () => {
      const src = `Text[^${marker}x].\n\n[^${marker}x]:\n`;
      const [n] = parseSidenotes(src, M(marker));
      const r = noteContentRange(n, src);
      expect(r.from).toBe(r.to);
      const next = apply(src, r, " hello");
      expect(parseSidenotes(next, M(marker))[0].content).toBe("hello");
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
    const [n] = parseSidenotes(src, M("~"));
    const c = noteEdit(n, src, M("~"), "The long note.")!;
    expect(c).toEqual({ from: src.indexOf("note."), to: src.indexOf("note."), insert: "long " });
  });
  it("keeps a space after the colon of an empty def", () => {
    const src = "Text[^~x].\n\n[^~x]:\n";
    const [n] = parseSidenotes(src, M("~"));
    const c = noteEdit(n, src, M("~"), "hi")!;
    expect(apply(src, c, c.insert)).toBe("Text[^~x].\n\n[^~x]: hi\n");
  });
  it("returns null when nothing changed", () => {
    const src = "Text^[~same] x\n";
    expect(noteEdit(parseSidenotes(src, M("~"))[0], src, M("~"), "same")).toBeNull();
  });
});

describe("inline bracket escaping", () => {
  const src = "Text^[~a] x\n";
  const [inl] = parseSidenotes(src, M("~"));
  it("escapes only unbalanced brackets", () => {
    expect(contentToSource(inl, "see [[link]] and ] or [", M("~"))).toBe("see [[link]] and \\] or \\[");
    expect(contentToSource(inl, "already \\] escaped", M("~"))).toBe("already \\] escaped");
  });
  it("round-trips a lone bracket through the source", () => {
    const next = apply(src, noteContentRange(inl, src), contentToSource(inl, "a ] b", M("~")));
    const [m] = parseSidenotes(next, M("~"));
    expect(m.kind).toBe("inline");
    expect(noteText(m, M("~"))).toBe("a ] b");
    expect(next.endsWith("] x\n")).toBe(true);
  });
  it("noteText leaves ref notes alone", () => {
    const s = "T[^~x]\n\n[^~x]: a \\] b\n";
    expect(noteText(parseSidenotes(s, M("~"))[0], M("~"))).toBe("a \\] b");
  });
});

describe("findEditedNote", () => {
  it("follows a ref note by label when an earlier note is removed (ids shift)", () => {
    const before = "A[^~a] B[^~b] C[^~c]\n\n[^~a]: aa\n[^~b]: bb\n[^~c]: cc\n";
    const b = parseSidenotes(before, M("~")).find((n) => n.label === "~b")!;
    expect(b.id).toBe("2");
    const after = parseSidenotes(before.replace("A[^~a] ", "A "), M("~"));
    const found = findEditedNote(after, "ref", "~b", null)!;
    expect(found.content).toBe("bb");
    expect(found.id).toBe("1");
    expect(after.find((n) => n.id === "2")!.label).toBe("~c"); // what a positional id would have hit
  });
  it("follows an inline note by position and returns null when it is gone", () => {
    const src = "x^[~one] y^[~two]\n";
    const pos = src.indexOf("^[~two]");
    expect(findEditedNote(parseSidenotes(src, M("~")), "inline", null, pos)!.content).toBe("two");
    expect(findEditedNote(parseSidenotes(src, M("~")), "inline", null, null)).toBeNull();
    expect(findEditedNote(parseSidenotes("x^[~one]\n", M("~")), "ref", "zz", null)).toBeNull();
  });
});
