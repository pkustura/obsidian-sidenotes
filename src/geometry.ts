import { decideMode } from "./mode";
import type { Mode } from "./mode";


export interface GeometryInput {
  /** Left/right edges of the text content, in host coordinates. */
  contentLeft: number;
  contentRight: number;
  /** Usable right edge of the host (clientWidth), in host coordinates; the left edge is 0. */
  hostRight: number;
  side: "left" | "right";
  noteWidth: number;
  gap: number;
}

export interface Geometry { left: number; width: number; freeSpace: number }

/** Where the sidenote column goes, and how much room the chosen margin has. */
export function columnGeometry(g: GeometryInput): Geometry {
  if (g.side === "right") {
    return { left: g.contentRight + g.gap, width: g.noteWidth, freeSpace: Math.max(0, g.hostRight - g.contentRight) };
  }
  return { left: g.contentLeft - g.gap - g.noteWidth, width: g.noteWidth, freeSpace: Math.max(0, g.contentLeft) };
}

export type SideSetting = "right" | "left" | "alternate";

export interface PlanInput {
  contentLeft: number;
  contentRight: number;
  hostRight: number;
  noteWidth: number;
  gap: number;
  isMobile: boolean;
  setting: SideSetting;
  /** Right/Left only: notes the main side can't fit try the other side. */
  overflow: boolean;
}

export interface SidePlan {
  /** Sides with room, main side first (alternate: right is main). */
  sides: ("left" | "right")[];
  geos: Partial<Record<"left" | "right", Geometry>>;
  mode: Mode;
}

export function allowedSides(setting: SideSetting, overflow: boolean): ("left" | "right")[] {
  if (setting === "alternate") return ["right", "left"];
  const other = setting === "right" ? "left" : "right";
  return overflow ? [setting, other] : [setting];
}

/** Which margins get a column, and where. Narrow mode when none has room. */
export function planSides(p: PlanInput): SidePlan {
  const sides: ("left" | "right")[] = [];
  const geos: SidePlan["geos"] = {};
  for (const side of allowedSides(p.setting, p.overflow)) {
    const geo = columnGeometry({ ...p, side });
    if (decideMode(geo.freeSpace, p.noteWidth, p.gap, p.isMobile) !== "wide") continue;
    sides.push(side);
    geos[side] = geo;
  }
  return { sides, geos, mode: sides.length > 0 ? "wide" : "narrow" };
}
