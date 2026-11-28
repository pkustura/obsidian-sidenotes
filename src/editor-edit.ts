import type { StateField } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { editorInfoField } from "obsidian";
import type SidenotesPlugin from "./main";
import type { EditCallbacks } from "./edit-box";
import { noteEdit, noteText } from "./edit-note";
import type { SidenoteEditorState } from "./editor";

/**
 * Callbacks that write an edit box's text into the note's source (Live Preview).
 * Each change is minimal and tagged as typing, so undo groups it like normal typing.
 */
export function noteEditCallbacks(
  view: EditorView,
  plugin: SidenotesPlugin,
  field: StateField<SidenoteEditorState>,
  id: string,
  setText: (text: string) => void,
  onEnd: () => void,
): EditCallbacks {
  // Look the note up after the previous change so its range is current.
  const current = () => view.state.field(field).notes.find((n) => n.id === id);
  return {
    onInput: (text) => {
      const note = current();
      if (!note) return;
      const change = noteEdit(note, view.state.doc.toString(), plugin.settings.marker, text);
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
      const note = current();
      if (note) setText(noteText(note));
      return true;
    },
    onEnd,
  };
}

/** The text a note's edit box starts with, or null if the note is gone. */
export function initialEditText(view: EditorView, field: StateField<SidenoteEditorState>, id: string): string | null {
  const note = view.state.field(field).notes.find((n) => n.id === id);
  return note ? noteText(note) : null;
}
