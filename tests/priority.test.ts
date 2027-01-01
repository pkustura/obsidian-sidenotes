import { describe, it, expect } from "vitest";
import { buildPriority, nearestNoteId } from "../src/priority";
import type { ParsedSidenote } from "../src/parse";

const note = (id: string, number: number, from: number, to: number): ParsedSidenote => ({
  id, number, kind: "ref", label: id, marker: "~", side: null, refs: [{ from, to }], content: "", def: null,
});

describe("buildPriority", () => {
  it("puts clicked first, then cursor-nearest, then the rest", () => {
    expect(buildPriority(["1", "2", "3"], "3", "2")).toEqual(["3", "2", "1"]);
  });
  it("keeps document order with no hints", () => {
    expect(buildPriority(["1", "2"], null, null)).toEqual(["1", "2"]);
  });
  it("does not duplicate when clicked equals cursor-nearest", () => {
    expect(buildPriority(["1", "2"], "2", "2")).toEqual(["2", "1"]);
  });
  it("ignores ids not in docOrder", () => {
    expect(buildPriority(["1", "2"], "9", "2")).toEqual(["2", "1"]);
  });
});

describe("nearestNoteId", () => {
  const notes = [note("1", 1, 10, 14), note("2", 2, 50, 54), note("3", 3, 90, 94)];
  it("returns the closer of two refs inside the window", () => {
    expect(nearestNoteId(notes, 40, { from: 0, to: 60 })).toBe("2");
  });
  it("ignores a closer ref outside the window", () => {
    expect(nearestNoteId(notes, 88, { from: 0, to: 60 })).toBe("2");
  });
  it("returns null when the window holds no refs", () => {
    expect(nearestNoteId(notes, 30, { from: 20, to: 40 })).toBeNull();
  });
  it("is 0 distance inside a ref, ties go to the lower number", () => {
    expect(nearestNoteId(notes, 12, { from: 0, to: 100 })).toBe("1");
    expect(nearestNoteId(notes, 32, { from: 0, to: 100 })).toBe("1");
  });
});
