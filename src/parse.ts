export interface SourceRange { from: number; to: number }
export interface ParsedSidenote {
  id: string;
  number: number;
  kind: "ref" | "inline";
  label: string | null;
  refs: SourceRange[];
  content: string;
  def: SourceRange | null;
}
export interface FootnoteRefToken { from: number; to: number; isSidenote: boolean; label: string | null }

export const DEFAULT_MARKER = "~";

export function isValidMarker(marker: string): boolean {
  return marker.length >= 1 && marker.length <= 8 && !/[\s\]]/.test(marker) && !/^[\d>\-+*#[^!|=`$\\:]/.test(marker);
}

interface Line { start: number; end: number; text: string }
interface Def { content: string; def: SourceRange }

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const DEF_START = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/;
const LABEL = /[^\]\s]+/y;
const BLANK_AFTER_NL = /[ \t]*\r?(\n|$)/y;

function splitLines(src: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start <= src.length) {
    const nl = src.indexOf("\n", start);
    const rawEnd = nl === -1 ? src.length : nl;
    const end = rawEnd > start && src[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd;
    lines.push({ start, end, text: src.slice(start, end) });
    if (nl === -1) break;
    start = nl + 1;
  }
  return lines;
}

const isBlank = (s: string) => /^[ \t]*$/.test(s);
const isIndented = (s: string) => /^( {4}|\t)/.test(s);

/** Mask of characters inside fenced code, inline code, or math. */
function excludedMask(src: string, lines: Line[]): Uint8Array {
  const mask = new Uint8Array(src.length);
  const mark = (a: number, b: number) => mask.fill(1, a, b);
  const lineAt = new Map(lines.map((l, i) => [l.start, i]));
  const n = src.length;
  let i = 0;
  while (i < n) {
    const li = lineAt.get(i);
    if (li !== undefined) {
      const m = FENCE_OPEN.exec(lines[li].text);
      if (m) {
        const fence = m[1];
        const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
        let k = li + 1;
        while (k < lines.length && !close.test(lines[k].text)) k++;
        const endLine = lines[Math.min(k, lines.length - 1)];
        mark(i, endLine.end);
        i = endLine.end;
        continue;
      }
    }
    const c = src[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "`") {
      let k = i;
      while (src[k] === "`") k++;
      const len = k - i;
      let j = k, found = -1;
      while (j < n) {
        if (src[j] === "\n") { BLANK_AFTER_NL.lastIndex = j + 1; if (BLANK_AFTER_NL.test(src)) break; }
        if (src[j] === "`") {
          let e = j;
          while (src[e] === "`") e++;
          if (e - j === len) { found = e; break; }
          j = e;
        } else j++;
      }
      if (found !== -1) { mark(i, found); i = found; } else i = k;
      continue;
    }
    if (c === "$") {
      if (src[i + 1] === "$") {
        const close = src.indexOf("$$", i + 2);
        if (close !== -1) { mark(i, close + 2); i = close + 2; } else i += 2;
        continue;
      }
      if (i + 1 < n && !/[\s\d]/.test(src[i + 1])) {
        let j = i + 1, found = -1;
        while (j < n) {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "\n") { BLANK_AFTER_NL.lastIndex = j + 1; if (BLANK_AFTER_NL.test(src)) break; }
          if (src[j] === "$" && !/\s/.test(src[j - 1]) && !/\d/.test(src[j + 1] ?? "")) { found = j + 1; break; }
          j++;
        }
        if (found !== -1) { mark(i, found); i = found; continue; }
      }
    }
    i++;
  }
  return mask;
}

function collectDefs(lines: Line[], mask: Uint8Array, marker: string): Map<string, Def> {
  const defs = new Map<string, Def>();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (mask[l.start]) continue;
    const m = DEF_START.exec(l.text);
    if (!m || !m[1].startsWith(marker) || m[1].length === marker.length) continue;
    const label = m[1].slice(marker.length);
    const body = [m[2]];
    let last = i;
    let k = i + 1;
    while (k < lines.length) {
      if (isIndented(lines[k].text) && !isBlank(lines[k].text)) {
        for (let b = last + 1; b < k; b++) body.push("");
        body.push(lines[k].text.replace(/^( {4}|\t)/, ""));
        last = k;
        k++;
      } else if (isBlank(lines[k].text)) k++;
      else break;
    }
    if (!defs.has(label)) {
      defs.set(label, { content: body.join("\n"), def: { from: l.start, to: lines[last].end } });
    }
    i = last;
  }
  return defs;
}

/** Index just past the `]` matching the `[` at `open`, or -1. */
function matchBracket(src: string, open: number, mask: Uint8Array): number {
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (mask[j]) continue;
    const c = src[j];
    if (c === "\\") j++;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return j + 1;
  }
  return -1;
}

interface RawRef extends FootnoteRefToken { inline: string | null }

function scanRaw(src: string, mask: Uint8Array, marker: string): RawRef[] {
  const out: RawRef[] = [];
  const lineStartOk = (pos: number) => {
    let s = pos;
    while (s > 0 && src[s - 1] !== "\n") s--;
    return pos - s <= 3 && /^ *$/.test(src.slice(s, pos));
  };
  const escaped = (pos: number) => {
    let k = pos;
    while (k > 0 && src[k - 1] === "\\") k--;
    return (pos - k) % 2 === 1;
  };
  for (let i = 0; i < src.length; i++) {
    if (mask[i]) continue;
    if ((src[i] === "[" || src[i] === "^") && escaped(i)) continue;
    if (src[i] === "[" && src[i + 1] === "^") {
      LABEL.lastIndex = i + 2;
      const m = LABEL.exec(src);
      if (!m || src[LABEL.lastIndex] !== "]") continue;
      const to = LABEL.lastIndex + 1;
      if (src[to] === ":" && lineStartOk(i)) { i = to - 1; continue; } // definition
      const sidenote = m[0].startsWith(marker) && m[0].length > marker.length;
      out.push({ from: i, to, isSidenote: sidenote, label: sidenote ? m[0].slice(marker.length) : m[0], inline: null });
      i = to - 1;
    } else if (src[i] === "^" && src[i + 1] === "[") {
      const to = matchBracket(src, i + 1, mask);
      if (to === -1) continue;
      const inner = src.slice(i + 2, to - 1).replace(/\r\n/g, "\n");
      const sidenote = inner.startsWith(marker);
      out.push({ from: i, to, isSidenote: sidenote, label: null, inline: sidenote ? inner.slice(marker.length) : inner });
      i = to - 1;
    }
  }
  return out;
}

export function scanFootnoteRefs(src: string, marker: string = DEFAULT_MARKER): FootnoteRefToken[] {
  return scanRaw(src, excludedMask(src, splitLines(src)), marker).map(({ from, to, isSidenote, label }) => ({ from, to, isSidenote, label }));
}

export function parseSidenotes(src: string, marker: string = DEFAULT_MARKER): ParsedSidenote[] {
  const lines = splitLines(src);
  const mask = excludedMask(src, lines);
  const defs = collectDefs(lines, mask, marker);
  const byLabel = new Map<string, ParsedSidenote>();
  const notes: ParsedSidenote[] = [];
  const add = (n: Omit<ParsedSidenote, "id" | "number">) => {
    const note = { ...n, id: String(notes.length + 1), number: notes.length + 1 };
    notes.push(note);
    return note;
  };
  for (const r of scanRaw(src, mask, marker)) {
    if (!r.isSidenote) continue;
    const range = { from: r.from, to: r.to };
    if (r.inline !== null) {
      add({ kind: "inline", label: null, refs: [range], content: r.inline, def: null });
      continue;
    }
    const existing = byLabel.get(r.label!);
    if (existing) { existing.refs.push(range); continue; }
    const d = defs.get(r.label!);
    if (!d) continue;
    byLabel.set(r.label!, add({ kind: "ref", label: r.label, refs: [range], content: d.content, def: d.def }));
  }
  return notes;
}
