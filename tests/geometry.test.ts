import { describe, it, expect } from "vitest";
import { columnGeometry, planSides } from "../src/geometry";

// All inputs are in host coordinates: the host's left edge is 0, its usable right edge is hostRight.
describe("columnGeometry", () => {
  const base = { contentLeft: 200, contentRight: 900, hostRight: 1300, noteWidth: 240, gap: 16 };

  it("places a right column one gap after the content edge", () => {
    expect(columnGeometry({ ...base, side: "right" })).toEqual({ left: 916, width: 240, freeSpace: 400 });
  });

  it("places a left column one gap before the content edge", () => {
    expect(columnGeometry({ ...base, side: "left" })).toEqual({ left: -56, width: 240, freeSpace: 200 });
  });

  it("reports free space even when it is smaller than the column", () => {
    expect(columnGeometry({ ...base, hostRight: 1000, side: "right" }).freeSpace).toBe(100);
  });

  it("never reports negative free space", () => {
    expect(columnGeometry({ ...base, contentRight: 1400, side: "right" }).freeSpace).toBe(0);
  });
});

describe("planSides", () => {
  // Free space: left 300, right 400; a column needs noteWidth + gap = 256.
  const base = { contentLeft: 300, contentRight: 900, hostRight: 1300, noteWidth: 240, gap: 16, isMobile: false, overflow: false };

  it("one-sided settings without overflow use only that side", () => {
    expect(planSides({ ...base, setting: "right" }).sides).toEqual(["right"]);
    expect(planSides({ ...base, setting: "left" }).sides).toEqual(["left"]);
  });

  it("overflow adds the other side after the main one", () => {
    expect(planSides({ ...base, setting: "right", overflow: true }).sides).toEqual(["right", "left"]);
    expect(planSides({ ...base, setting: "left", overflow: true }).sides).toEqual(["left", "right"]);
  });

  it("alternate uses both sides, right first, whatever the overflow toggle says", () => {
    expect(planSides({ ...base, setting: "alternate" }).sides).toEqual(["right", "left"]);
    expect(planSides({ ...base, setting: "alternate", overflow: true }).sides).toEqual(["right", "left"]);
  });

  it("drops sides without room; none left means narrow", () => {
    expect(planSides({ ...base, contentLeft: 100, setting: "right", overflow: true }).sides).toEqual(["right"]);
    expect(planSides({ ...base, contentLeft: 100, setting: "left" })).toMatchObject({ sides: [], mode: "narrow" });
    expect(planSides({ ...base, setting: "alternate", isMobile: true })).toMatchObject({ sides: [], mode: "narrow" });
  });

  it("gives geometry for every side it keeps", () => {
    const p = planSides({ ...base, setting: "alternate" });
    expect(p.mode).toBe("wide");
    expect(p.geos.right).toEqual({ left: 916, width: 240, freeSpace: 400 });
    expect(p.geos.left).toEqual({ left: 44, width: 240, freeSpace: 300 });
  });
});
