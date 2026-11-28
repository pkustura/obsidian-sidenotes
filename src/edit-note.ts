import type { ParsedSidenote, SourceRange } from "./parse";

const DEF_PREFIX = /^ {0,3}\[\^[^\]\s]+\]:[ \t]*/;

/**
 * The source span holding a note's editable text.
 * - ref: after "[^<marker><label>]:" and following spaces, to the end of the definition;
 * - inline: between "^[<marker>" and the closing "]".
 */
export function noteContentRange(note: ParsedSidenote, src: string, marker: string): SourceRange {
  if (note.kind === "inline") {
    const ref = note.refs[0];
    return { from: ref.from + 2 + marker.length, to: ref.to - 1 };
  }
  const def = note.def!;
  const nl = src.indexOf("\n", def.from);
  const firstLine = src.slice(def.from, nl < 0 ? src.length : nl);
  const m = DEF_PREFIX.exec(firstLine);
  const from = def.from + (m ? m[0].length : 0);
  return { from, to: Math.max(from, def.to) };
}

/** Editor text → source text: ref notes indent continuation lines; inline notes stay on one line. */
export function contentToSource(note: ParsedSidenote, text: string): string {
  const trimmed = text.replace(/\s+$/, "");
  if (note.kind === "inline") return escapeUnbalanced(trimmed.replace(/\s*\n\s*/g, " "));
  return trimmed
    .split("\n")
    .map((line, i) => (i > 0 && line !== "" ? "    " + line : line))
    .join("\n");
}

/** Backslash-escape brackets without a partner, so they can't end an inline note early. */
function escapeUnbalanced(text: string): string {
  const escape = new Set<number>();
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === "[") open.push(i);
    else if (c === "]") {
      if (open.length > 0) open.pop();
      else escape.add(i);
    }
  }
  for (const i of open) escape.add(i);
  let out = "";
  for (let i = 0; i < text.length; i++) out += (escape.has(i) ? "\\" : "") + text[i];
  return out;
}

/** The text shown in the edit box: inline notes show escaped brackets plainly. */
export function noteText(note: ParsedSidenote): string {
  return note.kind === "inline" ? note.content.replace(/\\([[\]])/g, "$1") : note.content;
}

export interface TextChange { from: number; to: number; insert: string }

/** The smallest single replacement turning `a` into `b` (offsets into `a`), or null if equal. */
export function minimalChange(a: string, b: string): TextChange | null {
  if (a === b) return null;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  const max = Math.min(a.length, b.length) - p;
  while (s < max && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { from: p, to: a.length - s, insert: b.slice(p, b.length - s) };
}

/** The document change that sets a note's text, kept minimal so undo groups like typing. */
export function noteEdit(note: ParsedSidenote, src: string, marker: string, text: string): TextChange | null {
  const range = noteContentRange(note, src, marker);
  let insert = contentToSource(note, text);
  // "[^~x]:" with nothing after it: keep a space after the colon.
  if (note.kind === "ref" && range.from === range.to && insert !== "" && src[range.from - 1] === ":") insert = " " + insert;
  const change = minimalChange(src.slice(range.from, range.to), insert);
  return change && { from: range.from + change.from, to: range.from + change.to, insert: change.insert };
}

/** Find an edited note by stable identity: a ref note by label, an inline note by its (mapped) position. */
export function findEditedNote(notes: ParsedSidenote[], kind: "ref" | "inline", label: string | null, pos: number | null): ParsedSidenote | null {
  if (kind === "ref") return notes.find((n) => n.kind === "ref" && n.label === label) ?? null;
  return pos === null ? null : (notes.find((n) => n.kind === "inline" && n.refs[0].from === pos) ?? null);
}
