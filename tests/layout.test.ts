import { describe, it, expect } from "vitest";
import { buildCells, packCell, layoutSidenotes, type Band, type LayoutNote, layoutColumns, resultForSide } from "../src/layout";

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
    const snapshot = JSON.parse(JSON.stringify(notes)) as typeof notes;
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

describe("layoutColumns", () => {
  const three = [
    { id: "1", refTop: 100, height: 50 },
    { id: "2", refTop: 110, height: 50 },
    { id: "3", refTop: 120, height: 50 },
  ];
  const base = {
    columnHeight: 1000, spacing: 10, maxDrift: 30, notes: three, priority: ["1", "2", "3"],
    obstacles: { left: [], right: [] },
  };
  const sidesOf = (r: ReturnType<typeof layoutColumns>) =>
    Object.fromEntries([...r.placed].map(([id, p]) => [id, p.side]));

  it("one side matches layoutSidenotes", () => {
    const r = layoutColumns({ ...base, sides: ["right"], alternate: false });
    const single = layoutSidenotes({ ...base, obstacles: [] });
    expect(r.collapsed).toEqual(["3"]);
    expect(r.collapsed).toEqual(single.collapsed);
    for (const [id, top] of single.placed) expect(r.placed.get(id)).toEqual({ side: "right", top });
  });

  it("overflow: what the main side collapses goes to the other side", () => {
    const r = layoutColumns({ ...base, sides: ["right", "left"], alternate: false });
    expect(sidesOf(r)).toEqual({ "1": "right", "2": "right", "3": "left" });
    expect(r.placed.get("3")!.top).toBe(120);
    expect(r.collapsed).toEqual([]);
  });

  it("alternate: notes alternate sides in document order", () => {
    const r = layoutColumns({ ...base, sides: ["right", "left"], alternate: true });
    expect(r.placed.get("1")).toEqual({ side: "right", top: 80 });
    expect(r.placed.get("3")).toEqual({ side: "right", top: 140 });
    expect(r.placed.get("2")).toEqual({ side: "left", top: 110 });
    expect(r.collapsed).toEqual([]);
  });

  it("an obstacle on the main side sends notes to the other side", () => {
    const r = layoutColumns({
      ...base, sides: ["right", "left"], alternate: false,
      obstacles: { left: [], right: [{ top: 90, bottom: 200 }] },
    });
    // The left column faces the same crowding a single column would.
    expect(sidesOf(r)).toEqual({ "1": "left", "2": "left" });
    expect(r.collapsed).toEqual(["3"]);
  });

  it("resultForSide lists notes on the other side as collapsed", () => {
    const r = layoutColumns({ ...base, sides: ["right", "left"], alternate: false });
    const right = resultForSide(r, "right");
    expect([...right.placed.keys()].sort()).toEqual(["1", "2"]);
    expect(right.collapsed).toEqual(["3"]);
    const left = resultForSide(r, "left");
    expect([...left.placed.keys()]).toEqual(["3"]);
    expect(left.collapsed).toEqual(["1", "2"]);
  });
});

describe("layoutColumns pinned note (editing)", () => {
  const base = { columnHeight: 1000, spacing: 10, maxDrift: 40, obstacles: { left: [], right: [] } };

  it("keeps the pinned note's side and top while it grows; others avoid it", () => {
    const notes = [
      { id: "1", refTop: 100, height: 120 },
      { id: "2", refTop: 160, height: 40 },
    ];
    const r = layoutColumns({ ...base, notes, priority: ["1", "2"], sides: ["right"], alternate: false, pinned: { id: "1", side: "right", top: 100 } });
    expect(r.placed.get("1")).toEqual({ side: "right", top: 100 });
    if (r.placed.has("2")) expect(r.placed.get("2")!.top).toBeGreaterThanOrEqual(100 + 120 + 10);
  });

  it("does not move a pinned note to the other margin", () => {
    const notes = [
      { id: "1", refTop: 100, height: 80 },
      { id: "2", refTop: 110, height: 80 },
    ];
    const pinned = { id: "2", side: "left" as const, top: 110 };
    const r = layoutColumns({ ...base, notes, priority: ["2", "1"], sides: ["right", "left"], alternate: false, pinned });
    expect(r.placed.get("2")).toEqual({ side: "left", top: 110 });
    expect(r.placed.get("1")?.side).toBe("right");
  });
});

describe("layoutColumns pinned note in alternate mode", () => {
  it("keeps every other note on its alternate side", () => {
    const notes = [1, 2, 3, 4].map((i) => ({ id: String(i), refTop: i * 300, height: 40 }));
    const base = { columnHeight: 2000, spacing: 10, maxDrift: 40, obstacles: { left: [], right: [] }, notes, priority: ["1", "2", "3", "4"], sides: ["right", "left"] as ("right" | "left")[], alternate: true };
    const free = layoutColumns(base);
    const pinned = layoutColumns({ ...base, pinned: { id: "2", side: "left", top: 600 } });
    for (const id of ["1", "3", "4"]) expect(pinned.placed.get(id)?.side).toBe(free.placed.get(id)?.side);
  });
});
