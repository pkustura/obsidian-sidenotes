/*
 * Layout algorithm ported from sidenotes.js by Said Achmiz (MIT).
 * Pure geometry: no DOM, no Obsidian. All coordinates are px relative to the
 * column top.
 */

export interface Band { top: number; bottom: number }
export interface LayoutNote {
  id: string;
  refTop: number;
  height: number;
  /** The only margin this note may use (layoutColumns); unset follows the settings. */
  side?: Side | null;
}

/**
 * Split a column into cells: the gaps between obstacles (each padded by
 * `spacing`, merged when overlapping or touching) and the column bottom.
 */
export function buildCells(columnHeight: number, obstacles: Band[], spacing: number): Band[] {
  const ranges: Band[] = obstacles.map((o) => ({
    top: Math.min(columnHeight, Math.max(0, o.top - spacing)),
    bottom: Math.min(columnHeight, Math.max(0, o.bottom + spacing)),
  }));
  // The column bottom is a zero-height proscribed range.
  ranges.push({ top: columnHeight, bottom: columnHeight });
  ranges.sort((a, b) => a.top - b.top);

  for (let i = 0; i < ranges.length - 1; i++) {
    const thisRange = ranges[i];
    const nextRange = ranges[i + 1];
    if (nextRange.top <= thisRange.bottom) {
      thisRange.bottom = Math.max(thisRange.bottom, nextRange.bottom);
      ranges.splice(i + 1, 1);
      i--; // re-check against the new neighbour (the original skips; this is a safe superset)
    }
  }

  const cells: Band[] = [];
  let prevBottom = 0;
  for (const range of ranges) {
    if (range.top - prevBottom > 0) cells.push({ top: prevBottom, bottom: range.top });
    prevBottom = range.bottom;
  }
  return cells;
}

/**
 * Position notes within one cell. Returns id -> absolute top (column coords).
 */
export function packCell(cell: Band, notes: LayoutNote[], spacing: number): Map<string, number> {
  const result = new Map<string, number>();
  if (notes.length === 0) return result;

  const cellHeight = cell.bottom - cell.top;
  const items = notes.map((n) => ({
    id: n.id,
    height: n.height,
    // Default: aligned with the reference, kept inside the cell.
    pos: Math.max(0, Math.min(n.refTop - cell.top, cellHeight - n.height)),
  }));
  items.sort((a, b) => (a.pos - b.pos) || (Number(a.id) - Number(b.id)));

  const getDistance = (a: number, b: number) =>
    items[b].pos - (items[a].pos + items[a].height + spacing);

  const shiftNotesUp = (idxs: number[], distance: number) => {
    for (const idx of idxs) items[idx].pos -= distance;
  };

  const pushNotesUp = (which: number[], force: number, brute = false): number => {
    const first = which[0];
    const roomToPush = first === 0
      ? items[first].pos
      : Math.max(0, getDistance(first - 1, first));
    const pushDistance = brute ? force : Math.floor(force / which.length);
    if (pushDistance <= roomToPush) {
      shiftNotesUp(which, pushDistance);
      return force - pushDistance;
    }
    shiftNotesUp(which, roomToPush);
    if (first === 0) return force - roomToPush;
    which.unshift(first - 1);
    return pushNotesUp(which, force - roomToPush, brute);
  };

  for (let i = 1; i < items.length; i++) {
    const overlapAbove = Math.max(0, -1 * getDistance(i - 1, i));
    if (overlapAbove === 0) continue;
    const pushUpForce = Math.round(overlapAbove / 2);
    items[i].pos += (overlapAbove - pushUpForce) + pushNotesUp([i - 1], pushUpForce);
  }

  const last = items[items.length - 1];
  const overlapOfBottom = Math.max(0, last.pos + last.height - cellHeight);
  if (overlapOfBottom > 0) pushNotesUp([items.length - 1], overlapOfBottom, true);

  for (const it of items) result.set(it.id, Math.round(it.pos) + cell.top);
  return result;
}

export interface LayoutInput {
  columnHeight: number;
  notes: LayoutNote[];
  obstacles: Band[];
  spacing: number;
  maxDrift: number;
  priority: string[];
}
export interface LayoutResult {
  placed: Map<string, number>;
  /** Ids of notes that could not be placed, in document order. */
  collapsed: string[];
}

/**
 * Admit notes in priority order. A note is admitted to the nearest cell where
 * the cell's notes, packed together, all stay within `maxDrift` of their refs.
 */
export function layoutSidenotes(input: LayoutInput): LayoutResult {
  const { columnHeight, notes, obstacles, spacing, maxDrift, priority } = input;
  const cells = buildCells(columnHeight, obstacles, spacing);
  const admitted = new Map<number, LayoutNote[]>();
  const byId = new Map(notes.map((n) => [n.id, n]));

  const order: LayoutNote[] = [];
  const seen = new Set<string>();
  for (const id of priority) {
    const n = byId.get(id);
    if (n && !seen.has(id)) { seen.add(id); order.push(n); }
  }
  for (const n of notes) if (!seen.has(n.id)) { seen.add(n.id); order.push(n); }

  const collapsedIds = new Set<string>();
  for (const note of order) {
    const candidates: { index: number; dist: number }[] = [];
    cells.forEach((cell, index) => {
      if (note.height > cell.bottom - cell.top) return;
      const ideal = Math.max(cell.top, Math.min(note.refTop, cell.bottom - note.height));
      const dist = Math.abs(ideal - note.refTop);
      if (dist <= maxDrift) candidates.push({ index, dist });
    });
    candidates.sort((a, b) => a.dist - b.dist || a.index - b.index);

    let done = false;
    for (const { index } of candidates) {
      const trialNotes = [...(admitted.get(index) ?? []), note];
      const trial = packCell(cells[index], trialNotes, spacing);
      const withinDrift = trialNotes.every((n) => Math.abs(trial.get(n.id)! - n.refTop) <= maxDrift);
      // Notes must keep document order across cells too (no crossing over obstacles).
      const entries: { n: LayoutNote; top: number; cell: number }[] = [];
      for (const [ci, cn] of [...admitted, [index, trialNotes] as [number, LayoutNote[]]]) {
        if (ci === index && cn !== trialNotes) continue;
        const tops = ci === index ? trial : packCell(cells[ci], cn, spacing);
        for (const n of cn) entries.push({ n, top: tops.get(n.id)!, cell: ci });
      }
      entries.sort((a, b) => (a.n.refTop - b.n.refTop) || (Number(a.n.id) - Number(b.n.id)));
      const keepsOrder = entries.every((e, i) => {
        if (i === 0) return true;
        const up = entries[i - 1];
        return up.top + up.n.height + (up.cell === e.cell ? spacing : 0) <= e.top;
      });
      // packCell can overflow a cell; notes must stay inside it.
      const fits = trialNotes.every((n) => {
        const top = trial.get(n.id)!;
        return top >= cells[index].top && top + n.height <= cells[index].bottom;
      });
      if (withinDrift && keepsOrder && fits) {
        admitted.set(index, trialNotes);
        done = true;
        break;
      }
    }
    if (!done) collapsedIds.add(note.id);
  }

  const placed = new Map<string, number>();
  for (const [index, cellNotes] of admitted) {
    for (const [id, top] of packCell(cells[index], cellNotes, spacing)) placed.set(id, top);
  }
  return { placed, collapsed: notes.filter((n) => collapsedIds.has(n.id)).map((n) => n.id) };
}

export type Side = "left" | "right";

export interface ColumnsInput {
  columnHeight: number;
  notes: LayoutNote[];
  spacing: number;
  maxDrift: number;
  priority: string[];
  /** Sides with room, main side first; length 1 or 2. */
  sides: Side[];
  /** The `sides` open to notes without a side of their own (default: all). */
  flow?: Side[];
  obstacles: Record<Side, Band[]>;
  /** Alternate sides in document order instead of overflowing from the main side. */
  alternate: boolean;
  /** A note held in place (being edited): kept at this side and top; others route around it. */
  pinned?: { id: string; side: Side; top: number } | null;
  /** Internal: document order used for alternating, so removing the pinned note shifts nobody. */
  alternateOrder?: string[];
}
export interface ColumnsResult {
  placed: Map<string, { side: Side; top: number }>;
  /** Ids no column placed, in document order. */
  collapsed: string[];
  /** All note ids in document order. */
  order: string[];
}

/**
 * Lay notes out over one or two margins. Each column first places its own
 * notes; then each column retries the notes the other one collapsed, after
 * its own (which keep priority). The first side to place a note keeps it.
 * A note with its own `side` goes there or collapses; it never changes margin.
 */
export function layoutColumns(input: ColumnsInput): ColumnsResult {
  const pin = input.pinned;
  const pinnedNote = pin && input.sides.includes(pin.side) ? input.notes.find((n) => n.id === pin.id) : undefined;
  if (pin && pinnedNote) {
    // Lay out the others with the pinned note as an obstacle on its side, then add it back.
    const band = { top: pin.top, bottom: pin.top + pinnedNote.height };
    const rest = layoutColumns({
      ...input,
      pinned: null,
      alternateOrder: input.notes.filter((n) => !n.side).map((n) => n.id),
      notes: input.notes.filter((n) => n !== pinnedNote),
      obstacles: { ...input.obstacles, [pin.side]: [...input.obstacles[pin.side], band] },
    });
    rest.placed.set(pin.id, { side: pin.side, top: pin.top });
    const order = input.notes.map((n) => n.id);
    return { placed: rest.placed, collapsed: order.filter((id) => !rest.placed.has(id)), order };
  }
  const { notes, sides, priority, alternate } = input;
  const flow = input.flow ?? sides;
  const order = notes.map((n) => n.id);
  const run = (side: Side, colNotes: LayoutNote[], extra: string[]) => {
    const ids = new Set(colNotes.map((n) => n.id));
    return layoutSidenotes({
      columnHeight: input.columnHeight,
      notes: colNotes,
      obstacles: input.obstacles[side],
      spacing: input.spacing,
      maxDrift: input.maxDrift,
      priority: [...priority.filter((id) => ids.has(id) && !extra.includes(id)), ...extra],
    });
  };

  const own = new Map<Side, LayoutNote[]>(sides.map((s) => [s, []]));
  const altIndex = new Map((input.alternateOrder ?? notes.filter((n) => !n.side).map((n) => n.id)).map((id, i) => [id, i]));
  for (const n of notes) {
    const side = n.side ?? (alternate ? flow[altIndex.get(n.id)! % flow.length] : flow[0]);
    own.get(side)?.push(n); // no column there: collapses
  }
  const fixed = new Set(notes.filter((n) => n.side).map((n) => n.id));

  const first = new Map(sides.map((s) => [s, run(s, own.get(s)!, [])]));
  const final = new Map(first);
  if (sides.length === 2) {
    for (const [i, side] of sides.entries()) {
      const other = sides[1 - i];
      if (!flow.includes(side)) continue;
      const extra = first.get(other)!.collapsed.filter((id) => !fixed.has(id));
      if (extra.length === 0) continue;
      const extraSet = new Set(extra);
      // Document order for packing; own notes still first in priority.
      const colNotes = notes.filter((n) => extraSet.has(n.id) || own.get(side)!.includes(n));
      final.set(side, run(side, colNotes, extra));
    }
  }

  const placed = new Map<string, { side: Side; top: number }>();
  for (const side of sides) {
    for (const [id, top] of final.get(side)!.placed) if (!placed.has(id)) placed.set(id, { side, top });
  }
  return { placed, collapsed: order.filter((id) => !placed.has(id)), order };
}

/** One column's view of a ColumnsResult: notes on other sides count as collapsed. */
export function resultForSide(r: ColumnsResult, side: Side): LayoutResult {
  const placed = new Map<string, number>();
  for (const [id, p] of r.placed) if (p.side === side) placed.set(id, p.top);
  return { placed, collapsed: r.order.filter((id) => !placed.has(id)) };
}
