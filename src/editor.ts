import { StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import { editorLivePreviewField } from "obsidian";
import type SidenotesPlugin from "./main";
import { parseSidenotes } from "./parse";
import type { ParsedSidenote } from "./parse";
import type { Mode } from "./mode";
import { definitionLineRanges, hiddenRefRanges } from "./editor-ranges";
import { sidenoteLayoutPlugin } from "./editor-layout";

export interface SidenoteEditorState {
  notes: ParsedSidenote[];
  collapsed: Set<string>;
  expanded: Set<string>;
  mode: Mode;
  clicked: string | null;
}

export const setCollapsed = StateEffect.define<string[]>();
export const setMode = StateEffect.define<Mode>();
export const toggleExpanded = StateEffect.define<string>();
export const setClicked = StateEffect.define<string | null>();
/** Re-parse with the current settings (e.g. after the marker changed). */
export const refreshNotes = StateEffect.define<null>();

class RefWidget extends WidgetType {
  constructor(readonly id: string, readonly number: number, readonly collapsed: boolean) {
    super();
  }
  eq(other: RefWidget): boolean {
    return other.id === this.id && other.number === this.number && other.collapsed === this.collapsed;
  }
  toDOM(): HTMLElement {
    const sup = document.createElement("sup");
    sup.className = "sidenote-ref" + (this.collapsed ? " is-collapsed" : "");
    sup.dataset.sidenoteId = this.id;
    sup.textContent = String(this.number);
    return sup;
  }
  ignoreEvent(): boolean {
    return false; // let clicks reach the editor's handlers (Task 8/9)
  }
}

export let sidenoteField: StateField<SidenoteEditorState>;

function makeField(plugin: SidenotesPlugin): StateField<SidenoteEditorState> {
  const parse = (state: EditorState) => parseSidenotes(state.doc.toString(), plugin.settings.marker);
  return StateField.define<SidenoteEditorState>({
    create: (state) => ({ notes: parse(state), collapsed: new Set(), expanded: new Set(), mode: "wide", clicked: null }),
    update(value, tr) {
      let next = value;
      const patch = (p: Partial<SidenoteEditorState>) => (next = { ...next, ...p });
      if (tr.docChanged || tr.effects.some((e) => e.is(refreshNotes))) {
        const notes = parse(tr.state);
        const ids = new Set(notes.map((n) => n.id));
        patch({
          notes,
          collapsed: new Set([...next.collapsed].filter((id) => ids.has(id))),
          expanded: new Set([...next.expanded].filter((id) => ids.has(id))),
          clicked: next.clicked && ids.has(next.clicked) ? next.clicked : null,
        });
      }
      for (const e of tr.effects) {
        if (e.is(setCollapsed)) patch({ collapsed: new Set(e.value) });
        else if (e.is(setMode)) patch({ mode: e.value });
        else if (e.is(setClicked)) patch({ clicked: e.value });
        else if (e.is(toggleExpanded)) {
          const expanded = new Set(next.expanded);
          if (!expanded.delete(e.value)) expanded.add(e.value);
          patch({ expanded });
        }
      }
      return next;
    },
  });
}

function buildDecorations(state: EditorState, field: StateField<SidenoteEditorState>): DecorationSet {
  if (!state.field(editorLivePreviewField, false)) return Decoration.none;
  const { notes, collapsed, mode } = state.field(field);
  const decos: Range<Decoration>[] = [];
  for (const r of hiddenRefRanges(notes, state.selection.ranges)) {
    const isCollapsed = mode === "narrow" || collapsed.has(r.id);
    decos.push(Decoration.replace({ widget: new RefWidget(r.id, r.number, isCollapsed) }).range(r.from, r.to));
  }
  for (const d of definitionLineRanges(notes)) {
    for (let pos = d.from; pos <= d.to; ) {
      const line = state.doc.lineAt(pos);
      decos.push(Decoration.line({ class: "sidenote-def" }).range(line.from));
      pos = line.to + 1;
    }
  }
  return Decoration.set(decos, true);
}

export function sidenotesEditorExtension(plugin: SidenotesPlugin): Extension {
  sidenoteField = makeField(plugin);
  const field = sidenoteField;
  return [
    field,
    EditorView.decorations.compute([field, "selection", editorLivePreviewField], (state) => buildDecorations(state, field)),
    sidenoteLayoutPlugin(plugin, field),
  ];
}
