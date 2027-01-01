import { describe, it, expect } from "vitest";
import { definitionInsertion, undefinedRefsIn } from "../src/auto-def";
import type { Markers } from "../src/parse";

const M = (main: string): Markers => ({ main, left: "", right: "" });

const apply = (src: string, ins: { pos: number; insert: string }) => src.slice(0, ins.pos) + ins.insert + src.slice(ins.pos);

describe("definitionInsertion", () => {
  it("goes before the definition of the next referenced note", () => {
    const src = "A[^~a] B[^~new] C[^~c]\n\n[^~a]: aa\n[^~c]: cc\n";
    expect(apply(src, definitionInsertion(src, M("~"), "~new"))).toBe("A[^~a] B[^~new] C[^~c]\n\n[^~a]: aa\n[^~new]: \n[^~c]: cc\n");
  });

  it("goes after the previous note's definition (incl. continuation lines) when no later one has a definition", () => {
    const src = "A[^~a] B[^~new]\n\n[^~a]: aa\n    more\n\nTail.\n";
    expect(apply(src, definitionInsertion(src, M("~"), "~new"))).toBe("A[^~a] B[^~new]\n\n[^~a]: aa\n    more\n[^~new]: \n\nTail.\n");
  });

  it("orders by first reference, not by definition position", () => {
    const src = "A[^~a] B[^~new] C[^~c]\n\n[^~c]: cc\n\nmiddle\n\n[^~a]: aa\n";
    // next referenced note with a definition is c
    expect(apply(src, definitionInsertion(src, M("~"), "~new"))).toBe("A[^~a] B[^~new] C[^~c]\n\n[^~new]: \n[^~c]: cc\n\nmiddle\n\n[^~a]: aa\n");
  });

  it("goes at the end of the file, after a blank line, when there are no definitions", () => {
    expect(apply("A[^~new] b\n", definitionInsertion("A[^~new] b\n", M("~"), "~new"))).toBe("A[^~new] b\n\n[^~new]: ");
    expect(apply("A[^~new] b", definitionInsertion("A[^~new] b", M("~"), "~new"))).toBe("A[^~new] b\n\n[^~new]: ");
    expect(apply("A[^~new] b\n\n", definitionInsertion("A[^~new] b\n\n", M("~"), "~new"))).toBe("A[^~new] b\n\n[^~new]: ");
  });

  it("uses the configured marker", () => {
    const src = "A[^sn-a] B[^sn-new]\n\n[^sn-a]: aa\n";
    expect(apply(src, definitionInsertion(src, M("sn-"), "sn-new"))).toBe("A[^sn-a] B[^sn-new]\n\n[^sn-a]: aa\n[^sn-new]: \n");
  });
});

describe("undefinedRefsIn", () => {
  const src = "A[^~a] B[^~new] C[^~c] `[^~code]` D[^1]\n\n[^~a]: aa\n";
  it("lists undefined sidenote refs overlapping a range", () => {
    expect(undefinedRefsIn(src, M("~"), 0, src.length)).toEqual(["~new", "~c"]);
    const at = src.indexOf("[^~new]");
    expect(undefinedRefsIn(src, M("~"), at + 3, at + 4)).toEqual(["~new"]);
    expect(undefinedRefsIn(src, M("~"), 0, 3)).toEqual([]); // [^~a] is defined
  });
});
