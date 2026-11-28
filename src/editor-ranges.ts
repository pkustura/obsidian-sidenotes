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

const DEF_LABEL = /^ {0,3}(\[\^[^\]\s]+\]:)/;

/** The `[^~label]:` prefix of each definition, to show as the note's number; skipped where the selection touches it. */
export function definitionLabelRanges(
  notes: ParsedSidenote[],
  slice: (from: number, to: number) => string,
  selection: readonly SourceRange[],
): RefRange[] {
  const out: RefRange[] = [];
  for (const n of notes) {
    if (!n.def) continue;
    // The label is on the definition's first line; never more than a short prefix.
    const m = DEF_LABEL.exec(slice(n.def.from, Math.min(n.def.to, n.def.from + 300)));
    if (!m) continue;
    const from = n.def.from + m[0].length - m[1].length;
    const r = { from, to: from + m[1].length };
    if (!selection.some((s) => touches(r, s))) out.push({ ...r, id: n.id, number: n.number });
  }
  return out;
}
