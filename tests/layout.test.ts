import { describe, it, expect } from "vitest";
import { buildCells, packCell, layoutSidenotes, type Band, type LayoutNote } from "../src/layout";

describe("buildCells", () => {
  it("splits the column around padded, merged obstacles", () => {
    expect(buildCells(1000, [{ top: 200, bottom: 300 }, { top: 305, bottom: 400 }], 10))
      .toEqual([{ top: 0, bottom: 190 }, { top: 410, bottom: 1000 }]);
  });
  it("is one cell with no obstacles", () => {
    expect(buildCells(500, [], 10)).toEqual([{ top: 0, bottom: 500 }]);
  });
});

describe("buildCells clamping and merging", () => {
  it("ignores an obstacle wholly below the column", () => {
    expect(buildCells(1000, [{ top: 1100, bottom: 1200 }], 10)).toEqual([{ top: 0, bottom: 1000 }]);
  });
  it("clamps an obstacle partly below the column", () => {
    expect(buildCells(1000, [{ top: 900, bottom: 1200 }], 10)).toEqual([{ top: 0, bottom: 890 }]);
  });
  it("ignores an obstacle wholly above the column", () => {
    expect(buildCells(1000, [{ top: -200, bottom: -100 }], 10)).toEqual([{ top: 0, bottom: 1000 }]);
  });
  it("merges nested and chained obstacles", () => {
    expect(buildCells(1000, [{ top: 100, bottom: 500 }, { top: 200, bottom: 300 }, { top: 400, bottom: 450 }], 10))
      .toEqual([{ top: 0, bottom: 90 }, { top: 510, bottom: 1000 }]);
  });
});

describe("packCell", () => {
  it("does not mutate its inputs", () => {
    const notes = [{ id: "2", refTop: 120, height: 50 }, { id: "1", refTop: 100, height: 50 }];
    const snapshot = JSON.parse(JSON.stringify(notes));
    const c = { top: 0, bottom: 1000 };
    packCell(c, notes, 10);
    expect(notes).toEqual(snapshot);
    expect(c).toEqual({ top: 0, bottom: 1000 });
  });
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

describe("layoutSidenotes", () => {
  const three = [
    { id: "1", refTop: 100, height: 50 },
    { id: "2", refTop: 110, height: 50 },
    { id: "3", refTop: 120, height: 50 },
  ];
  const base = { columnHeight: 1000, obstacles: [], spacing: 10 };

  it("places everything when drift is unlimited", () => {
    const r = layoutSidenotes({ ...base, notes: three, maxDrift: 1e9, priority: ["1", "2", "3"] });
    expect(r.collapsed).toEqual([]);
    const tops = ["1", "2", "3"].map((id) => r.placed.get(id)!);
    for (let i = 0; i < tops.length - 1; i++) expect(tops[i] + 50 + 10).toBeLessThanOrEqual(tops[i + 1]);
  });
  it("collapses the lowest-priority note that would drift too far", () => {
    const r = layoutSidenotes({ ...base, notes: three, maxDrift: 30, priority: ["1", "2", "3"] });
    expect(r.collapsed).toEqual(["3"]);
    for (const n of three) {
      if (r.placed.has(n.id)) expect(Math.abs(r.placed.get(n.id)! - n.refTop)).toBeLessThanOrEqual(30);
    }
  });
  it("a promoted note displaces a neighbour", () => {
    const r = layoutSidenotes({ ...base, notes: three, maxDrift: 30, priority: ["3", "1", "2"] });
    expect(r.collapsed).toEqual(["2"]);
    expect(r.placed.has("3")).toBe(true);
  });
  it("crowding does not move distant notes", () => {
    const r = layoutSidenotes({
      ...base, notes: [...three, { id: "4", refTop: 600, height: 50 }], maxDrift: 30, priority: ["1", "2", "3", "4"],
    });
    expect(r.placed.get("4")).toBe(600);
  });
  it("a reference inside an obstacle goes to the nearest cell within drift", () => {
    const notes = [{ id: "1", refTop: 250, height: 50 }];
    const o = { ...base, notes, obstacles: [{ top: 200, bottom: 300 }], priority: ["1"] };
    expect(layoutSidenotes({ ...o, maxDrift: 50 }).collapsed).toEqual(["1"]);
    expect(layoutSidenotes({ ...o, maxDrift: 100 }).placed.get("1")).toBe(310);
  });
  it("a note taller than every cell collapses", () => {
    const r = layoutSidenotes({ ...base, notes: [{ id: "1", refTop: 100, height: 2000 }], maxDrift: 1e9, priority: ["1"] });
    expect(r.collapsed).toEqual(["1"]);
  });
  it("is deterministic", () => {
    const input = { ...base, notes: three, maxDrift: 30, priority: ["3", "1", "2"] };
    expect(layoutSidenotes(input)).toEqual(layoutSidenotes(input));
  });
  it("never lets admitted notes cross, even at large drift", () => {
    const notes = [
      { id: "1", refTop: 160, height: 13 },
      { id: "2", refTop: 206, height: 51 },
      { id: "3", refTop: 212, height: 107 },
      { id: "4", refTop: 220, height: 122 },
    ];
    const maxDrift = 100;
    const r = layoutSidenotes({ columnHeight: 300, notes, obstacles: [], spacing: 16, maxDrift, priority: ["1", "2", "4", "3"] });
    const placed = notes.filter((n) => r.placed.has(n.id));
    for (const n of placed) expect(Math.abs(r.placed.get(n.id)! - n.refTop)).toBeLessThanOrEqual(maxDrift);
    for (let i = 0; i < placed.length - 1; i++) {
      expect(r.placed.get(placed[i].id)! + placed[i].height + 16).toBeLessThanOrEqual(r.placed.get(placed[i + 1].id)!);
    }
  });
  it("keeps notes inside their cells and clear of obstacles", () => {
    const notes = [
      { id: "1", refTop: 73, height: 127 },
      { id: "2", refTop: 123, height: 102 },
      { id: "3", refTop: 167, height: 27 },
      { id: "4", refTop: 171, height: 40 },
    ];
    const maxDrift = 100;
    const r = layoutSidenotes({
      columnHeight: 300, notes, obstacles: [{ top: 166, bottom: 205 }], spacing: 16, maxDrift, priority: ["4", "2", "1", "3"],
    });
    const placed = notes.filter((n) => r.placed.has(n.id));
    for (const n of placed) {
      const top = r.placed.get(n.id)!;
      expect(Math.abs(top - n.refTop)).toBeLessThanOrEqual(maxDrift);
      // padded obstacle band is [150, 221)
      expect(top + n.height <= 150 || top >= 221).toBe(true);
    }
    for (let i = 0; i < placed.length - 1; i++) {
      expect(r.placed.get(placed[i].id)! + placed[i].height + 16).toBeLessThanOrEqual(r.placed.get(placed[i + 1].id)!);
    }
  });
  const checkGlobal = (notes: LayoutNote[], obstacles: Band[], priority: string[]) => {
    const maxDrift = 100;
    const r = layoutSidenotes({ columnHeight: 300, notes, obstacles, spacing: 16, maxDrift, priority });
    const placed = notes
      .filter((n) => r.placed.has(n.id))
      .sort((a, b) => (a.refTop - b.refTop) || (Number(a.id) - Number(b.id)));
    for (const n of placed) expect(Math.abs(r.placed.get(n.id)! - n.refTop)).toBeLessThanOrEqual(maxDrift);
    for (let i = 0; i < placed.length - 1; i++) {
      expect(r.placed.get(placed[i].id)! + placed[i].height).toBeLessThanOrEqual(r.placed.get(placed[i + 1].id)!);
    }
  };
  it("keeps document order across cells (example 1)", () => {
    checkGlobal(
      [{ id: "1", refTop: 98, height: 46 }, { id: "2", refTop: 149, height: 22 }, { id: "3", refTop: 179, height: 33 }],
      [{ top: 189, bottom: 229 }], ["3", "2", "1"],
    );
  });
  it("keeps document order across cells (example 2)", () => {
    checkGlobal(
      [
        { id: "1", refTop: 87, height: 74 }, { id: "2", refTop: 89, height: 85 }, { id: "3", refTop: 125, height: 10 },
        { id: "4", refTop: 146, height: 18 }, { id: "5", refTop: 168, height: 77 },
      ],
      [{ top: 135, bottom: 205 }], ["1", "2", "3", "4", "5"],
    );
  });
});
