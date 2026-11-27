import type { ParsedSidenote, SourceRange } from "./parse";

/** Clicked note first, then the note nearest the cursor, then the rest in document order. */
export function buildPriority(docOrder: string[], clicked: string | null, cursorNearest: string | null): string[] {
  const known = new Set(docOrder);
  const out: string[] = [];
  for (const id of [clicked, cursorNearest]) {
    if (id !== null && known.has(id) && !out.includes(id)) out.push(id);
  }
  for (const id of docOrder) if (!out.includes(id)) out.push(id);
  return out;
}

/** The note whose first reference is closest to `pos`, among those whose first reference lies inside `window`. */
export function nearestNoteId(notes: ParsedSidenote[], pos: number, window: SourceRange): string | null {
  let best: ParsedSidenote | null = null;
  let bestDist = Infinity;
  for (const n of notes) {
    const ref = n.refs[0];
    if (!ref || ref.from < window.from || ref.to > window.to) continue;
    const dist = pos >= ref.from && pos <= ref.to ? 0 : Math.min(Math.abs(pos - ref.from), Math.abs(pos - ref.to));
    if (dist < bestDist || (dist === bestDist && best !== null && n.number < best.number)) {
      best = n;
      bestDist = dist;
    }
  }
  return best ? best.id : null;
}
