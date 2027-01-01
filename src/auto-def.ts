import { ViewPlugin } from "@codemirror/view";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type SidenotesPlugin from "./main";
import { activeMarkers, markersOf, parseSidenotes, scanFootnoteRefs } from "./parse";
import type { Markers } from "./parse";

/** Labels (marker included) of sidenote refs without a definition that overlap [from, to], in document order, once each. */
export function undefinedRefsIn(src: string, markers: Markers, from: number, to: number): string[] {
  const defined = new Set(parseSidenotes(src, markers).filter((n) => n.kind === "ref").map((n) => n.label!));
  const out: string[] = [];
  for (const t of scanFootnoteRefs(src, markers)) {
    if (!t.isSidenote || t.label === null || defined.has(t.label) || out.includes(t.label)) continue;
    if (t.from <= to && t.to >= from) out.push(t.label);
  }
  return out;
}

/**
 * Where to insert an empty definition for `label`, keeping definitions in reference order:
 * before the definition of the next referenced note that has one; else after the previous
 * one's; else at the end of the file after a blank line.
 */
export function definitionInsertion(src: string, markers: Markers, label: string): { pos: number; insert: string } {
  const stub = `[^${label}]: `;
  const defs = new Map(
    parseSidenotes(src, markers)
      .filter((n) => n.kind === "ref" && n.def)
      .map((n) => [n.label!, n.def!]),
  );
  const order: string[] = [];
  for (const t of scanFootnoteRefs(src, markers)) {
    if (t.isSidenote && t.label !== null && !order.includes(t.label)) order.push(t.label);
  }
  const i = order.indexOf(label);
  if (i >= 0) {
    const next = order.slice(i + 1).find((l) => defs.has(l));
    if (next) return { pos: defs.get(next)!.from, insert: `${stub}\n` };
    const prev = order.slice(0, i).reverse().find((l) => defs.has(l));
    if (prev) return { pos: defs.get(prev)!.to, insert: `\n${stub}` };
  }
  const gap = src.endsWith("\n\n") || src.length === 0 ? "" : src.endsWith("\n") ? "\n" : "\n\n";
  return { pos: src.length, insert: `${gap}${stub}` };
}


/**
 * After you type a sidenote ref with no definition and move the cursor out of it,
 * insert an empty definition in reference order (see definitionInsertion).
 * Only refs touched by typing count, so moving through existing undefined refs does nothing.
 */
export function autoDefinitionPlugin(plugin: SidenotesPlugin) {
  return ViewPlugin.fromClass(
    class {
      pending = new Set<string>();
      constructor(readonly view: EditorView) {}

      update(u: ViewUpdate): void {
        const s = plugin.settings;
        if (!s.autoDefinitions) {
          this.pending.clear();
          return;
        }
        const markers = markersOf(s);
        const openers = activeMarkers(markers).map((m) => `[^${m.marker}`);
        if (u.docChanged && u.transactions.some((tr) => tr.isUserEvent("input"))) {
          let src: string | null = null;
          u.changes.iterChangedRanges((_fa, _ta, fromB, toB) => {
            // Cheap check first: only lines with a sidenote opener can hold a new ref.
            const from = u.state.doc.lineAt(fromB).from, to = u.state.doc.lineAt(toB).to;
            const lines = u.state.doc.sliceString(from, to);
            if (!openers.some((o) => lines.includes(o))) return;
            src ??= u.state.doc.toString();
            for (const l of undefinedRefsIn(src, markers, fromB, toB)) this.pending.add(l);
          });
        }
        if (this.pending.size === 0 || !(u.docChanged || u.selectionSet)) return;

        const src = u.state.doc.toString();
        const refs = scanFootnoteRefs(src, markers);
        const ready: string[] = [];
        for (const label of this.pending) {
          const mine = refs.filter((t) => t.isSidenote && t.label === label);
          if (mine.length === 0) {
            this.pending.delete(label); // typed away
            continue;
          }
          const touched = mine.some((r) => u.state.selection.ranges.some((sel) => sel.from <= r.to && sel.to >= r.from));
          if (!touched) ready.push(label);
        }
        if (ready.length === 0) return;
        for (const l of ready) this.pending.delete(l);
        // Never dispatch inside an update.
        queueMicrotask(() => {
          for (const label of ready) {
            const doc = this.view.state.doc.toString();
            if (!undefinedRefsIn(doc, markers, 0, doc.length).includes(label)) continue;
            const ins = definitionInsertion(doc, markers, label);
            this.view.dispatch({ changes: { from: ins.pos, insert: ins.insert }, userEvent: "input.sidenote-definition" });
          }
        });
      }
    },
  );
}
