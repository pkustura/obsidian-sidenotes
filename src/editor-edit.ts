import { MapMode } from "@codemirror/state";
import type { ChangeSet, StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { editorInfoField } from "obsidian";
import type SidenotesPlugin from "./main";
import type { EditCallbacks } from "./edit-box";
import { findEditedNote, noteEdit, noteText } from "./edit-note";
import { markersOf } from "./parse";
import type { ParsedSidenote } from "./parse";
import type { SidenoteEditorState } from "./editor";

/** Open edit sessions per editor, told about every document change. */
const trackers = new WeakMap<EditorView, Set<(changes: ChangeSet) => void>>();

/** Editor extension that keeps edit sessions' note identities current. */
export const editSessionTracker = EditorView.updateListener.of((u) => {
  if (u.docChanged) trackers.get(u.view)?.forEach((f) => f(u.changes));
});

export interface NoteEditSession {
  readonly text: string;
  readonly callbacks: EditCallbacks;
  /** The note being edited, or null once it is gone. Ids are positional; this is not. */
  resolve(): ParsedSidenote | null;
}

/**
 * Start editing `note` (Live Preview). The session follows the note itself — a
 * ref note by its label, an inline note by its position mapped through every
 * change — so renumbering can never redirect typing into another note. When the
 * note disappears, `requestEnd` closes the box.
 */
export function startNoteEdit(
  view: EditorView,
  plugin: SidenotesPlugin,
  field: StateField<SidenoteEditorState>,
  note: ParsedSidenote,
  setText: (text: string) => void,
  requestEnd: () => void,
  onEnd: () => void,
): NoteEditSession {
  const kind = note.kind;
  const label = note.label;
  let pos: number | null = note.refs[0].from;
  const track = (changes: ChangeSet) => {
    if (pos !== null) pos = changes.mapPos(pos, 1, MapMode.TrackDel);
  };
  let set = trackers.get(view);
  if (!set) trackers.set(view, (set = new Set()));
  set.add(track);

  const resolve = (): ParsedSidenote | null => findEditedNote(view.state.field(field).notes, kind, label, pos);

  const callbacks: EditCallbacks = {
    onInput: (text) => {
      const current = resolve();
      if (!current) return requestEnd();
      const change = noteEdit(current, view.state.doc.toString(), markersOf(plugin.settings), text);
      if (change) view.dispatch({ changes: change, userEvent: "input.type" });
    },
    onKey: (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const undo = mod && key === "z" && !e.shiftKey;
      const redo = mod && ((key === "z" && e.shiftKey) || key === "y");
      if (!undo && !redo) return false;
      // Undo/redo the document (same history as normal typing), then show the result.
      e.preventDefault();
      const editor = view.state.field(editorInfoField, false)?.editor;
      if (undo) editor?.undo();
      else editor?.redo();
      const current = resolve();
      if (current) setText(noteText(current, markersOf(plugin.settings)));
      else requestEnd();
      return true;
    },
    onEnd: () => {
      set.delete(track);
      onEnd();
    },
  };
  return { text: noteText(note, markersOf(plugin.settings)), callbacks, resolve };
}
