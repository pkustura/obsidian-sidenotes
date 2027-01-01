import { StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import { Component, editorInfoField, editorLivePreviewField } from "obsidian";
import { renderNote } from "./render";
import { openEditBox } from "./edit-box";
import type { EditBox } from "./edit-box";
import { editSessionTracker, startNoteEdit } from "./editor-edit";
import { autoDefinitionPlugin } from "./auto-def";
import type SidenotesPlugin from "./main";
import { activeMarkers, markersOf, parseSidenotes } from "./parse";
import type { ParsedSidenote } from "./parse";
import type { Mode } from "./mode";
import { definitionLabelRanges, definitionLineRanges, hiddenRefRanges } from "./editor-ranges";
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
    const sup = createEl("sup");
    sup.className = "sidenote-ref" + (this.collapsed ? " is-collapsed" : "");
    sup.dataset.sidenoteId = this.id;
    sup.textContent = String(this.number);
    return sup;
  }
  ignoreEvent(): boolean {
    return false; // let clicks reach the editor's handlers (Task 8/9)
  }
}

/** Shows a definition's `[^~label]:` prefix as the note's number (cursor reveals the raw label). */
class DefLabelWidget extends WidgetType {
  constructor(readonly number: number) {
    super();
  }
  eq(other: DefLabelWidget): boolean {
    return other.number === this.number;
  }
  toDOM(): HTMLElement {
    return createSpan({ cls: "sidenote-def-label", text: String(this.number) });
  }
  ignoreEvent(): boolean {
    return false; // a click places the cursor, which reveals the label
  }
}

interface InlineState {
  id: string;
  component: Component;
  body: HTMLElement;
  numberEl: HTMLElement;
  /** Latest content, kept current while editing so the render after editing is fresh. */
  content: string;
  box: EditBox | null;
  /** Releases the edit session's change tracking (called on end and on destroy). */
  release: (() => void) | null;
}
const inlineStates = new WeakMap<HTMLElement, InlineState>();

/**
 * Narrow-mode (or unplaceable) note shown as a block below its reference's line.
 * Click its text to edit it in place, like a margin note.
 */
class InlineNoteWidget extends WidgetType {
  constructor(
    readonly plugin: SidenotesPlugin,
    readonly field: StateField<SidenoteEditorState>,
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
  private render(st: InlineState): void {
    st.component.unload();
    st.component = new Component();
    st.component.load();
    st.body.empty();
    void renderNote(this.plugin.app, st.content, st.body, this.sourcePath, st.component);
  }
  toDOM(view: EditorView): HTMLElement {
    const div = createDiv();
    div.className = "sidenote-inline";
    div.dataset.sidenoteId = this.id;
    const numberEl = div.createSpan({ cls: "sidenote-number", text: String(this.number) });
    const body = div.createDiv({ cls: "sidenote-content" });
    const st: InlineState = { id: this.id, component: new Component(), body, numberEl, content: this.content, box: null, release: null };
    inlineStates.set(div, st);
    this.render(st);
    body.addEventListener("click", (e) => {
      if (st.box || (e.target as HTMLElement).closest("a")) return; // links still work
      const note = view.state.field(this.field).notes.find((n) => n.id === st.id);
      if (!note) return;
      let session: ReturnType<typeof startNoteEdit> | null = null;
      const end = () => {
        if (!st.box) return;
        st.box.close();
        st.box = null;
        div.removeClass("is-editing");
        this.render(st);
        st.release?.();
        st.release = null;
      };
      session = startNoteEdit(view, this.plugin, this.field, note, (t) => st.box?.setText(t), end, () => {});
      div.addClass("is-editing");
      st.box = openEditBox(body, session.text, session.callbacks, end);
      st.release = () => session?.callbacks.onEnd();
    });
    return div;
  }
  /** Reuse the DOM for the same note, so typing (which changes content) keeps the box. */
  updateDOM(dom: HTMLElement): boolean {
    const st = inlineStates.get(dom);
    if (!st || st.id !== this.id) return false;
    st.numberEl.setText(String(this.number));
    if (st.content === this.content) return true;
    st.content = this.content;
    if (!st.box) this.render(st);
    return true;
  }
  destroy(dom: HTMLElement): void {
    const st = inlineStates.get(dom);
    if (st?.box) {
      // Release the session without re-rendering a DOM that is going away.
      st.box.close();
      st.box = null;
    }
    st?.release?.();
    st?.component.unload();
    inlineStates.delete(dom);
  }
  ignoreEvent(): boolean {
    return true; // clicks and keys inside the box don't reach the editor
  }
}

const NO_NOTES: ParsedSidenote[] = [];

export let sidenoteField: StateField<SidenoteEditorState>;

function makeField(plugin: SidenotesPlugin): StateField<SidenoteEditorState> {
  const parse = (state: EditorState): ParsedSidenote[] => {
    const src = state.doc.toString();
    const markers = markersOf(plugin.settings);
    // Most files have no sidenotes: skip the parse, and keep the same empty array so
    // nothing downstream sees a change.
    if (!activeMarkers(markers).some(({ marker: m }) => src.includes(`[^${m}`) || src.includes(`^[${m}`))) return NO_NOTES;
    return parseSidenotes(src, markers);
  };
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
  for (const r of definitionLabelRanges(notes, (from, to) => state.doc.sliceString(from, to), state.selection.ranges)) {
    decos.push(Decoration.replace({ widget: new DefLabelWidget(r.number) }).range(r.from, r.to));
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
    const widget = new InlineNoteWidget(plugin, field, n.id, n.number, n.content, sourcePath);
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
    editSessionTracker,
    autoDefinitionPlugin(plugin),
  ];
}
