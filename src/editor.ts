import { StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import { Component, MarkdownRenderer, editorInfoField, editorLivePreviewField } from "obsidian";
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

const inlineComponents = new WeakMap<HTMLElement, Component>();

/** Narrow-mode (or unplaceable) note shown as a block below its reference's line. */
class InlineNoteWidget extends WidgetType {
  constructor(
    readonly plugin: SidenotesPlugin,
    readonly id: string,
    readonly number: number,
    readonly content: string,
    readonly sourcePath: string,
  ) {
    super();
  }
  eq(other: InlineNoteWidget): boolean {
    return other.id === this.id && other.number === this.number && other.content === this.content && other.sourcePath === this.sourcePath;
  }
  toDOM(): HTMLElement {
    const div = document.createElement("div");
    div.className = "sidenote-inline";
    div.dataset.sidenoteId = this.id;
    div.createSpan({ cls: "sidenote-number", text: String(this.number) });
    const body = div.createDiv({ cls: "sidenote-content" });
    const component = new Component();
    component.load();
    inlineComponents.set(div, component);
    void MarkdownRenderer.render(this.plugin.app, this.content, body, this.sourcePath, component);
    return div;
  }
  destroy(dom: HTMLElement): void {
    inlineComponents.get(dom)?.unload();
    inlineComponents.delete(dom);
  }
  ignoreEvent(): boolean {
    return true; // clicks/links inside the box don't move the cursor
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
        else if (e.is(setMode)) {
          // Widening closes inline notes: the margin shows them again.
          if (e.value === "wide" && next.mode === "narrow") patch({ mode: e.value, expanded: new Set() });
          else patch({ mode: e.value });
        }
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

function buildDecorations(plugin: SidenotesPlugin, state: EditorState, field: StateField<SidenoteEditorState>): DecorationSet {
  if (!state.field(editorLivePreviewField, false)) return Decoration.none;
  const { notes, collapsed, mode, expanded } = state.field(field);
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
  const sourcePath = state.field(editorInfoField, false)?.file?.path ?? "";
  for (const n of notes) {
    if (!expanded.has(n.id)) continue;
    const line = state.doc.lineAt(n.refs[0].from);
    const widget = new InlineNoteWidget(plugin, n.id, n.number, n.content, sourcePath);
    decos.push(Decoration.widget({ widget, block: true, side: 1 }).range(line.to));
  }
  return Decoration.set(decos, true);
}

export function sidenotesEditorExtension(plugin: SidenotesPlugin): Extension {
  sidenoteField = makeField(plugin);
  const field = sidenoteField;
  return [
    field,
    EditorView.decorations.compute([field, "selection", editorLivePreviewField], (state) => buildDecorations(plugin, state, field)),
    sidenoteLayoutPlugin(plugin, field),
  ];
}
