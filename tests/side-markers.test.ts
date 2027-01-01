import { describe, it, expect } from "vitest";
import { isValidMarker, markersOf, matchMarker, parseSidenotes } from "../src/parse";
import type { Markers } from "../src/parse";
import { contentToSource, findEditedNote, noteContentRange, noteEdit, noteText } from "../src/edit-note";
import { definitionInsertion, undefinedRefsIn } from "../src/auto-def";
import { keyOfNote, sidenoteKeysForSection } from "../src/reading-keys";
import { planSides, reserveSides } from "../src/geometry";
import { layoutColumns } from "../src/layout";
import type { Side } from "../src/layout";

const braces: Markers = { main: "~", left: "{", right: "}" };
const arrows: Markers = { main: "~", left: "~<", right: "~>" };
const words: Markers = { main: "sn-", left: "sn-l", right: "sn-r" };

describe("side markers: parsing", () => {
  it("reads the side from the marker, for references and inline notes", () => {
    const src = "a[^{x] b[^}x] c[^~x] d^[{left] e^[}right] f^[~plain]\n\n[^{x]: L\n[^}x]: R\n[^~x]: M\n";
    expect(parseSidenotes(src, braces).map((n) => [n.side, n.label, n.content])).toEqual([
      ["left", "{x", "L"], ["right", "}x", "R"], [null, "~x", "M"],
      ["left", null, "left"], ["right", null, "right"], [null, null, "plain"]]);
  });
  it("the longest marker wins, so a side marker can extend the main one", () => {
    expect(parseSidenotes("a^[~<l] b^[~>r] c^[~m]", arrows).map((n) => [n.side, n.content])).toEqual([["left", "l"], ["right", "r"], [null, "m"]]);
  });
  it("empty side markers are off, and the main marker wins a clash", () => {
    expect(parseSidenotes("a^[{x]", { ...braces, left: "" })).toEqual([]);
    expect(matchMarker("{x", { main: "{", left: "{", right: "}" })?.side).toBeNull();
  });
  it("turned off, footnotes starting with a side marker stay plain", () => {
    const off = markersOf({ marker: "~", sideMarkers: false, leftMarker: "{", rightMarker: "}" });
    expect(parseSidenotes("a^[{a, b} is a set] b[^}x] c^[~m]\n\n[^}x]: R\n", off).map((n) => n.content)).toEqual(["m"]);
  });
  it("accepts the default markers", () => {
    expect([braces.left, braces.right].every(isValidMarker)).toBe(true);
  });
  it("a backslash keeps a plain footnote plain", () => {
    expect(parseSidenotes("a^[\\{set} notation]", braces)).toEqual([]);
  });
  it("a note's text can start with a marker character", () => {
    expect(parseSidenotes("a^[{{x] b^[~{y] c^[}{z]", braces).map((n) => [n.side, n.content])).toEqual([["left", "{x"], [null, "{y"], ["right", "{z"]]);
    expect(parseSidenotes("a^[~\\<b]", arrows).map((n) => [n.side, n.content])).toEqual([[null, "\\<b"]]);
  });
});

describe("side markers: editing", () => {
  for (const [markers, text] of [[braces, "{x"], [braces, "}x"], [braces, "~x"], [arrows, "<x"], [arrows, ">x"], [arrows, "\\x"], [words, "left"], [words, "right"]] as [Markers, string][]) {
    it(`text ${JSON.stringify(text)} keeps its margin and round-trips (${markers.left})`, () => {
      for (const m of [markers.main, markers.left, markers.right]) {
        const src = `a^[${m} old] b`;
        const [n] = parseSidenotes(src, markers);
        const c = noteEdit(n, src, markers, text)!;
        const next = src.slice(0, c.from) + c.insert + src.slice(c.to);
        const [e] = parseSidenotes(next, markers);
        expect([e.marker, e.side]).toEqual([n.marker, n.side]);
        expect(noteText(e, markers)).toBe(text);
        expect(noteEdit(e, next, markers, text)).toBeNull();
      }
    });
  }
  it("adds a backslash only when the text would change the marker", () => {
    const [n] = parseSidenotes("a^[~x]", arrows);
    expect(contentToSource(n, "<b", arrows)).toBe("\\<b");
    expect(contentToSource(n, "a < b", arrows)).toBe("a < b");
    expect(contentToSource(n, "<b", braces)).toBe("<b");
  });
  it("same label under different markers stays separate", () => {
    const src = "a[^{x] b[^}x]\n\n[^{x]: L\n[^}x]: R\n";
    const r = findEditedNote(parseSidenotes(src, braces), "ref", "}x", null)!;
    const range = noteContentRange(r, src);
    expect(src.slice(range.from, range.to)).toBe("R");
  });
  it("creates definitions with the reference's marker", () => {
    const src = "a[^{x] b[^}x]\n\n[^{x]: L\n";
    expect(undefinedRefsIn(src, braces, 0, src.length)).toEqual(["}x"]);
    expect(definitionInsertion(src, braces, "}x").insert).toBe("\n[^}x]: ");
  });
});

describe("side markers: reading view keys", () => {
  it("tells sides apart even with the same label or text", () => {
    const src = "a[^{x] b[^}x] c^[{t] d^[}t]";
    const keys = sidenoteKeysForSection(src, braces, ["{x", "}x", "[inline1", "[inline2"]);
    expect(keys).toEqual(["r:{x", "r:}x", "i:{t", "i:}t"]);
    expect(parseSidenotes(`${src}\n\n[^{x]: L\n[^}x]: R\n`, braces).map(keyOfNote)).toEqual(keys);
  });
});

describe("side markers: layout", () => {
  const note = (id: string, refTop: number, side: Side | null = null) => ({ id, refTop, height: 50, side });
  const base = { columnHeight: 1000, spacing: 10, maxDrift: 30, priority: [], obstacles: { left: [], right: [] } };
  const sidesOf = (r: ReturnType<typeof layoutColumns>) => Object.fromEntries([...r.placed].map(([id, p]) => [id, p.side]));

  it("puts a note in the margin it asks for", () => {
    const r = layoutColumns({ ...base, notes: [note("1", 100), note("2", 110, "left")], sides: ["right", "left"], flow: ["right"], alternate: false });
    expect(sidesOf(r)).toEqual({ "1": "right", "2": "left" });
  });
  it("collapses it rather than switching sides", () => {
    const crowd = [note("1", 100, "left"), note("2", 110, "left"), note("3", 120, "left")];
    expect(layoutColumns({ ...base, notes: crowd, sides: ["right", "left"], alternate: false }).collapsed).toEqual(["3"]);
    expect(layoutColumns({ ...base, notes: [note("1", 100, "left")], sides: ["right"], alternate: false }).collapsed).toEqual(["1"]);
  });
  it("other notes don't spill into a column that exists only for side markers", () => {
    const notes = [note("1", 100), note("2", 110), note("3", 120), note("4", 600, "left")];
    const at = (flow: Side[]) => layoutColumns({ ...base, notes, sides: ["right", "left"], flow, alternate: false });
    expect(at(["right"]).collapsed).toEqual(["3"]);
    expect(at(["right", "left"]).collapsed).toEqual([]);
    expect(layoutColumns({ ...base, notes, sides: ["left"], flow: [], alternate: false }).collapsed).toEqual(["1", "2", "3"]);
  });
  it("alternation skips them, also while one is being edited", () => {
    const notes = [note("1", 100), note("2", 300, "left"), note("3", 500)];
    const input = { ...base, notes, sides: ["right", "left"] as Side[], alternate: true };
    const want = { "1": "right", "2": "left", "3": "left" };
    expect(sidesOf(layoutColumns(input))).toEqual(want);
    expect(sidesOf(layoutColumns({ ...input, pinned: { id: "2", side: "left", top: 300 } }))).toEqual(want);
  });
  it("plans a column for asked-for sides and keeps the setting's sides apart", () => {
    const p = planSides({ contentLeft: 300, contentRight: 900, hostRight: 1300, noteWidth: 240, gap: 16, isMobile: false, setting: "right", overflow: false, fixed: ["left"] });
    expect([p.sides, p.flow]).toEqual([["right", "left"], ["right"]]);
  });
  it("makes room only where the notes go", () => {
    const l = { side: "left" as const }, r = { side: "right" as const }, any = { side: null };
    expect(reserveSides([l], "right")).toBe("left");
    expect(reserveSides([l, any], "right")).toBe("both");
    expect(reserveSides([any], "left")).toBe("left");
    expect(reserveSides([any, r], "right")).toBe("right");
    expect(reserveSides([any], "alternate")).toBe("both");
  });
});
