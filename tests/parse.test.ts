import { describe, it, expect } from "vitest";
import { parseSidenotes, scanFootnoteRefs, isValidMarker, DEFAULT_MARKER } from "../src/parse";
import type { Markers } from "../src/parse";

const M = (main: string): Markers => ({ main, left: "", right: "" });

describe("parseSidenotes", () => {
  it("numbers ref and inline notes in order of first reference", () => {
    const src = "A[^~x] B^[~inline *em*] C[^~y]\n\n[^~y]: why\n[^~x]: ex\n";
    const n = parseSidenotes(src, M("~"));
    expect(n.map(s => [s.number, s.kind, s.label, s.content])).toEqual([
      [1, "ref", "~x", "ex"], [2, "inline", null, "inline *em*"], [3, "ref", "~y", "why"]]);
    expect(src.slice(n[0].refs[0].from, n[0].refs[0].to)).toBe("[^~x]");
    expect(src.slice(n[1].refs[0].from, n[1].refs[0].to)).toBe("^[~inline *em*]");
  });
  it("shares one number for repeated refs", () => {
    const n = parseSidenotes("a[^~a] b[^~a]\n\n[^~a]: note\n", M("~"));
    expect(n).toHaveLength(1); expect(n[0].refs).toHaveLength(2);
  });
  it("ignores undefined refs and orphan definitions", () => {
    expect(parseSidenotes("a[^~missing]\n\n[^~orphan]: x\n", M("~"))).toEqual([]);
  });
  it("does not consume regular footnotes", () => {
    expect(parseSidenotes("a[^1] b^[plain]\n\n[^1]: one\n", M("~"))).toEqual([]);
  });
  it("reads multi-line definitions and dedents them", () => {
    const n = parseSidenotes("a[^~m]\n\n[^~m]: first\n    second\n\n    third\nnot part\n", M("~"));
    expect(n[0].content).toBe("first\nsecond\n\nthird");
  });
  it("skips code fences, inline code and math", () => {
    const src = "```\n[^~a]\n```\n`[^~a]` $[^~a]$\n$$\n^[~b]\n$$\n\n[^~a]: x\n";
    expect(parseSidenotes(src, M("~"))).toEqual([]);
  });
  it("handles CRLF and a final line without newline", () => {
    const n = parseSidenotes("a[^~x]\r\n\r\n[^~x]: ex", M("~"));
    expect(n[0].content).toBe("ex");
  });
  it("handles nested brackets in inline notes", () => {
    expect(parseSidenotes("a^[~see [link](u) here]", M("~"))[0].content).toBe("see [link](u) here");
  });
  it("reports def span in original offsets and keeps CRLF out of content", () => {
    const src = "a[^~m]\r\n\r\n[^~m]: one\r\n    two\r\nrest";
    const n = parseSidenotes(src, M("~"));
    expect(n[0].content).toBe("one\ntwo");
    expect(src.slice(n[0].def!.from, n[0].def!.to)).toBe("[^~m]: one\r\n    two");
  });
  it("first definition wins for duplicate labels", () => {
    expect(parseSidenotes("a[^~a]\n\n[^~a]: first\n[^~a]: second\n", M("~"))[0].content).toBe("first");
  });
  it("recognises definitions only at line start", () => {
    expect(parseSidenotes("a[^~a]\n\nfoo [^~a]: x\n", M("~"))).toEqual([]);
  });
  it("does not treat prices as math", () => {
    const n = parseSidenotes("costs $5 and $10 a[^~a]\n\n[^~a]: x\n", M("~"));
    expect(n).toHaveLength(1);
  });
  it("skips refs inside tilde fences", () => {
    expect(parseSidenotes("~~~\n[^~a]\n~~~\n\n[^~a]: x\n", M("~"))).toEqual([]);
  });
});
describe("marker", () => {
  it("honours a custom marker and ignores the default one", () => {
    const n = parseSidenotes("a[^sn-x] b[^~y]\n\n[^sn-x]: ex\n[^~y]: why\n", M("sn-"));
    expect(n.map(s => s.label)).toEqual(["sn-x"]);
  });
  it("supports multi-character markers for inline notes", () => {
    const n = parseSidenotes("a^[sn-text] b^[~no]", M("sn-"));
    expect(n.map(s => s.content)).toEqual(["text"]);
  });
  it("exports the default marker", () => { expect(DEFAULT_MARKER).toBe("~"); });
  it("validates markers", () => {
    for (const ok of ["~", "sn-", "%", "@"]) expect(isValidMarker(ok)).toBe(true);
    for (const bad of ["", ">", "-", "+", "*", "#", "[", "^", "!", "|", "=", "`", "$", "\\", ":", "1", "a b", "x]", "123456789"]) expect(isValidMarker(bad)).toBe(false);
  });
});
describe("robustness", () => {
  it("skips masked brackets when matching inline notes", () => {
    expect(parseSidenotes("a^[~use `]` here]", M("~"))[0].content).toBe("use `]` here");
  });
  it("does not let inline code cross a blank line", () => {
    const n = parseSidenotes("a ` b\n\nc[^~a] `\n\n[^~a]: x\n", M("~"));
    expect(n).toHaveLength(1);
  });
  it("ignores backslash-escaped refs", () => {
    expect(parseSidenotes("\\[^~a] \\^[~x]\n\n[^~a]: n\n", M("~"))).toEqual([]);
  });
  it("masks an unclosed fence to EOF", () => {
    expect(parseSidenotes("```\n[^~a]\n\n[^~a]: x\n", M("~"))).toEqual([]);
  });
});
describe("scanFootnoteRefs", () => {
  it("returns regular and sidenote refs in order, not definitions", () => {
    const t = scanFootnoteRefs("a[^1] b[^~x] c^[i] d^[~j]\n\n[^1]: o\n[^~x]: p\n", M("~"));
    expect(t.map(r => [r.isSidenote, r.label])).toEqual([[false,"1"],[true,"~x"],[false,null],[true,null]]);
  });
});
