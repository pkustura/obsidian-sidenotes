/*
 * Layout algorithm ported from sidenotes.js by Said Achmiz (MIT).
 * Pure geometry: no DOM, no Obsidian. All coordinates are px relative to the
 * column top.
 */

export interface Band { top: number; bottom: number }
export interface LayoutNote { id: string; refTop: number; height: number }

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
