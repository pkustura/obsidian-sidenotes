import type { ParsedSidenote, SourceRange } from "./parse";

export interface RefRange { from: number; to: number; id: string; number: number }

const touches = (r: SourceRange, s: SourceRange) => s.from <= r.to && s.to >= r.from;

/** References to render as widgets: those no selection range touches (overlap or shared edge). In document order. */
export function hiddenRefRanges(notes: ParsedSidenote[], selection: readonly SourceRange[]): RefRange[] {
  const out: RefRange[] = [];
  for (const n of notes) {
    for (const r of n.refs) {
      if (!selection.some((s) => touches(r, s))) out.push({ from: r.from, to: r.to, id: n.id, number: n.number });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Definition spans of reference-form notes. */
export function definitionLineRanges(notes: ParsedSidenote[]): SourceRange[] {
  return notes.filter((n) => n.def).map((n) => ({ from: n.def!.from, to: n.def!.to }));
}
