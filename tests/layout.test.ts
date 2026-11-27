import { describe, it, expect } from "vitest";
import { buildCells, packCell } from "../src/layout";

describe("buildCells", () => {
  it("splits the column around padded, merged obstacles", () => {
    expect(buildCells(1000, [{ top: 200, bottom: 300 }, { top: 305, bottom: 400 }], 10))
      .toEqual([{ top: 0, bottom: 190 }, { top: 410, bottom: 1000 }]);
  });
  it("is one cell with no obstacles", () => {
    expect(buildCells(500, [], 10)).toEqual([{ top: 0, bottom: 500 }]);
  });
});

describe("packCell", () => {
  const cell = { top: 0, bottom: 1000 };
  it("aligns a lone note with its reference", () => {
    expect(packCell(cell, [{ id: "1", refTop: 100, height: 50 }], 10).get("1")).toBe(100);
  });
  it("splits an overlap between the two notes", () => {
    const p = packCell(cell, [{ id: "1", refTop: 100, height: 50 }, { id: "2", refTop: 120, height: 50 }], 10);
    expect([p.get("1"), p.get("2")]).toEqual([80, 140]);
  });
  it("pushes down only when blocked by the cell top", () => {
    const p = packCell(cell, [{ id: "1", refTop: 0, height: 50 }, { id: "2", refTop: 10, height: 50 }], 10);
    expect([p.get("1"), p.get("2")]).toEqual([0, 60]);
  });
  it("pushes up from the cell bottom", () => {
    expect(packCell({ top: 0, bottom: 100 }, [{ id: "1", refTop: 80, height: 50 }], 10).get("1")).toBe(50);
  });
});
