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
