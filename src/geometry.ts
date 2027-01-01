import { decideMode } from "./mode";
import type { Mode } from "./mode";
import type { Side } from "./layout";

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
  /** Margins that notes ask for with their marker; they get a column whatever the setting. */
  fixed?: Side[];
}

export interface SidePlan {
  /** Sides with room, main side first (alternate: right is main). */
  sides: ("left" | "right")[];
  /** The `sides` the setting allows, for notes that don't pick one. */
  flow: Side[];
  geos: Partial<Record<"left" | "right", Geometry>>;
  mode: Mode;
}

/** Margins for notes that don't pick one, main side first. */
function flowSides(setting: SideSetting, overflow: boolean): Side[] {
  if (setting === "alternate") return ["right", "left"];
  const other = setting === "right" ? "left" : "right";
  return overflow ? [setting, other] : [setting];
}

export function allowedSides(setting: SideSetting, overflow: boolean, fixed: Side[] = []): Side[] {
  return [...new Set([...flowSides(setting, overflow), ...fixed])];
}

/** The margins notes ask for with their marker. */
export function fixedSides(notes: { side: Side | null }[]): Side[] {
  return [...new Set(notes.flatMap((n) => n.side ?? []))];
}

/** Which margins "Make room" reserves for these notes (overflow reserves the main side only). */
export function reserveSides(notes: { side: Side | null }[], setting: SideSetting): Side | "both" {
  const main: Side[] = notes.every((n) => n.side) ? [] : flowSides(setting, false);
  const sides = new Set([...main, ...fixedSides(notes)]);
  if (sides.size === 2) return "both";
  return sides.has("left") ? "left" : "right";
}

/** Classes on the note's host element that styles.css uses to make room. */
export function applyHostClasses(host: HTMLElement, notes: { side: Side | null }[], setting: SideSetting): void {
  const reserve = reserveSides(notes, setting);
  host.toggleClass("has-sidenotes", notes.length > 0);
  host.toggleClass("sidenotes-left", notes.length > 0 && reserve === "left");
  host.toggleClass("sidenotes-both", notes.length > 0 && reserve === "both");
}

/** Which margins get a column, and where. Narrow mode when none has room. */
export function planSides(p: PlanInput): SidePlan {
  const sides: ("left" | "right")[] = [];
  const geos: SidePlan["geos"] = {};
  for (const side of allowedSides(p.setting, p.overflow, p.fixed)) {
    const geo = columnGeometry({ ...p, side });
    if (decideMode(geo.freeSpace, p.noteWidth, p.gap, p.isMobile) !== "wide") continue;
    sides.push(side);
    geos[side] = geo;
  }
  const flow = flowSides(p.setting, p.overflow).filter((s) => sides.includes(s));
  return { sides, flow, geos, mode: sides.length > 0 ? "wide" : "narrow" };
}
