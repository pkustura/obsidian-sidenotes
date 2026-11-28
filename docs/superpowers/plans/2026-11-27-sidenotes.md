# Obsidian Sidenotes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Obsidian plugin that renders `[^~label]` / `^[~text]` footnotes as margin sidenotes in Live Preview and Reading view, collapsing to clickable numbers when there isn't room.

**Architecture:** There are three pure, unit-tested modules: a parser, a layout engine ported from `sidenotes.js`, and a priority builder. A shared `MarginColumn` DOM controller renders and positions notes. Two thin adapters drive it: a CodeMirror 6 extension for Live Preview and a post-processor plus a per-leaf controller for Reading view.

**Tech Stack:** TypeScript 5, esbuild, Obsidian plugin API, CodeMirror 6 (`@codemirror/state`, `@codemirror/view`, provided by Obsidian at runtime), vitest.

**Spec:** `docs/superpowers/specs/2026-11-27-sidenotes-design.md`. Read it before starting any task.

## Global Constraints

- No runtime dependencies beyond `obsidian` and `@codemirror/*`. Mark them `external` in esbuild.
- MIT license. The header of `src/layout.ts` and the README credit "sidenotes.js by Said Achmiz (MIT)".
- Sidenote numbering is its own sequence (1, 2, 3…), in order of first reference, independent of regular footnotes.
- Plain `[^1]` footnotes must render exactly as Obsidian renders them without the plugin.
- Default settings: sidenote marker `~`, side `right`, note width `240` px, make room `off`, prioritize note at cursor `on`, max drift `10` × line height, minimum gap `16` px, long-note max height `50`% of view height.
- Cursor-priority debounce is ~300 ms.
- Styling uses Obsidian CSS variables (`--text-muted`, `--font-smaller`, `--background-modifier-border`, `--text-accent`), never hard-coded colours.
- Mobile (`Platform.isMobile`) is always in narrow mode. Source mode renders nothing.
- DOM reads and writes are never interleaved. In the editor, use `view.requestMeasure({ read, write })`. In Reading view, read everything first, then write, inside one `requestAnimationFrame`.
- Typing must stay responsive. Layout is never run synchronously inside a transaction or an input event handler.

## Review Focus

1. **Sidenote syntax inside fenced code, inline code, or math** must stay literal, with no marker and no margin note. Test in Task 2.
2. **The same label referenced twice, a reference with no definition, and a definition with no reference.** Repeated refs share one number and one margin note, anchored at the first ref. An undefined ref stays plain text and takes no number. An orphan definition is ignored. Test in Task 2.
3. **A note taller than any free band, or a reference sitting inside a wide-obstacle band.** The note collapses rather than overlapping or vanishing. Test in Task 4.
4. **Editing a note's text while it's shown in the margin.** Its height changes, so layout must re-run and the height cache must invalidate by content. Manual check in Task 8, step "edit-in-place".
5. **Windows line endings (`\r\n`) and a definition on the last line without a trailing newline** must parse identically to `\n`. Test in Task 2.

---

## File Structure

```
package.json, tsconfig.json, esbuild.config.mjs, vitest.config.ts
manifest.json, versions.json, styles.css, README.md, LICENSE, .gitignore
scripts/link-vault.sh          symlink build output into test-vault
src/main.ts                    plugin shell: load settings, register adapters, settings-change fan-out
src/settings.ts                SidenotesSettings, DEFAULT_SETTINGS, SidenotesSettingTab
src/parse.ts                   parseSidenotes(), scanFootnoteRefs(): pure
src/layout.ts                  buildCells(), packCell(), layoutSidenotes(): pure port of sidenotes.js
src/priority.ts                buildPriority(), nearestNoteId(): pure
src/mode.ts                    decideMode(): pure
src/column.ts                  MarginColumn: DOM controller shared by both views
src/editor-ranges.ts           hiddenRefRanges(), definitionLineRanges(): pure
src/editor.ts                  CM6 StateField + ViewPlugin for Live Preview
src/reading.ts                 post-processor + ReadingController per leaf
tests/*.test.ts                unit tests for each pure module
test-vault/                    manual-test vault with sample notes
docs/superpowers/notes/obsidian-footnote-dom.md   Task 1 findings
```

---

### Task 1: Scaffold, test vault, and verify Obsidian's footnote handling

This task settles the spec's "Verify first" item. Its findings decide the selectors in Task 6. **Pause after Step 6 and show the human partner the findings.**

**Files:**
- Create: everything under "File Structure" except `src/*` (apart from a stub `src/main.ts`) and `tests/*`
- Create: `test-vault/Sidenotes basic.md`, `test-vault/Sidenotes crowded.md`, `test-vault/Sidenotes obstacles.md`, `test-vault/Sidenotes mixed footnotes.md`
- Create: `docs/superpowers/notes/obsidian-footnote-dom.md`

**Interfaces:**
- Produces: `npm run build` → `main.js` at the repo root; `npm run dev` (watch); `npm test` (vitest run); `scripts/link-vault.sh` links `main.js`, `manifest.json` and `styles.css` into `test-vault/.obsidian/plugins/sidenotes/`.
- Produces: `manifest.json` with `id: "sidenotes"`, `name: "Sidenotes"`, `minAppVersion: "1.5.0"`, `isDesktopOnly: false`.

- [ ] **Step 1: `git init`, add a `.gitignore`** covering `node_modules/`, `main.js`, `test-vault/.obsidian/`, `.DS_Store`. Move the existing `sidenotes.js` to `reference/sidenotes.js` (kept for porting, not bundled).
- [ ] **Step 2: Scaffold** `package.json`, `tsconfig.json` (strict, `lib: ["DOM","ES2020"]`), `esbuild.config.mjs` (entry `src/main.ts`, cjs, externals `obsidian`, `electron`, `@codemirror/*`, `@lezer/*`), `vitest.config.ts` (`environment: "node"`, include `tests/**/*.test.ts`), stub `src/main.ts` exporting an empty `Plugin` subclass, MIT `LICENSE`, `versions.json`.
- [ ] **Step 3: Verify the build.** Run `npm install && npm run build && npm test`. Expected: `main.js` is produced; vitest reports "No test files found" (exit code ignored for now, or `passWithNoTests: true`).
- [ ] **Step 4: Write the test-vault notes.** Each note must contain:
  - basic: two reference sidenotes, one with a multi-line definition, plus one inline `^[~…]`;
  - crowded: five sidenotes on consecutive lines, each two to three sentences long;
  - obstacles: a wide table and a large image between sidenotes;
  - mixed: regular `[^1]` and `^[inline]` footnotes interleaved with sidenotes; the same `[^~a]` referenced twice; an undefined `[^~missing]`; a sidenote-like string inside a code fence and inline code.
- [ ] **Step 5: Inspect DOM.** Open `test-vault` in Obsidian with no plugin enabled. In devtools, record the following for **both** Reading view and Live Preview:
  - Does `[^~a]` render as a footnote at all?
  - What element, classes, `id` and `href` does the reference get? What about the definition `li`?
  - What DOM does `^[~text]` produce? Does the `>` survive as text?
  - In Reading view, are section `div`s removed when scrolled far away? Is the footnotes section a separate section?
  - In Live Preview, which classes does Obsidian put on footnote refs (`cm-footref` or similar) and on definition lines?
- [ ] **Step 6: Write the findings** to `docs/superpowers/notes/obsidian-footnote-dom.md`: one heading per question, with literal selectors and a short DOM excerpt. End with a "Decision" line saying either "native footnote DOM is usable for `[^~…]`" or "`>` rejected; Reading view will rewrite from source via `ctx.getSectionInfo`".
- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "chore: scaffold plugin, test vault, and footnote DOM findings"
```

---

### Task 2: Parser

**Files:**
- Create: `src/parse.ts`
- Test: `tests/parse.test.ts`

**Interfaces:**
- Produces:

```ts
export interface SourceRange { from: number; to: number }
export interface ParsedSidenote {
  id: string;                 // String(number)
  number: number;             // 1-based, order of first reference
  kind: "ref" | "inline";
  label: string | null;       // "a" for [^~a]; null for inline
  refs: SourceRange[];        // every reference span, in order; refs[0] anchors the margin note
  content: string;            // markdown, leading marker stripped (inline), continuation lines dedented
  def: SourceRange | null;    // full definition span incl. continuation lines (kind "ref")
}
export interface FootnoteRefToken { from: number; to: number; isSidenote: boolean; label: string | null }
export const DEFAULT_MARKER = "~";
export function isValidMarker(marker: string): boolean; // rules in spec "Marker validation"
export function parseSidenotes(src: string, marker?: string): ParsedSidenote[];   // marker defaults to DEFAULT_MARKER
export function scanFootnoteRefs(src: string, marker?: string): FootnoteRefToken[]; // ALL footnote refs (regular + side), document order
```

The syntax rules:
- Reference: `[^~label]` where the label matches `[^\]\s]+`.
- Definition: a line starting `[^~label]: `. It continues over the following lines indented by ≥ 4 spaces or a tab, and also over blank lines when they are followed by an indented line.
- Inline: `^[~…]` with balanced brackets.
- `scanFootnoteRefs` also returns regular `[^x]` and `^[x]` refs, but not definitions. Task 6 uses it to align DOM refs with source refs.
- Skip fenced code (```` ``` ```` / `~~~`), inline code spans, `$$…$$` and `$…$`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("parseSidenotes", () => {
  it("numbers ref and inline notes in order of first reference", () => {
    const src = "A[^~x] B^[~inline *em*] C[^~y]\n\n[^~y]: why\n[^~x]: ex\n";
    const n = parseSidenotes(src);
    expect(n.map(s => [s.number, s.kind, s.label, s.content])).toEqual([
      [1, "ref", "x", "ex"], [2, "inline", null, "inline *em*"], [3, "ref", "y", "why"]]);
    expect(src.slice(n[0].refs[0].from, n[0].refs[0].to)).toBe("[^~x]");
    expect(src.slice(n[1].refs[0].from, n[1].refs[0].to)).toBe("^[~inline *em*]");
  });
  it("shares one number for repeated refs", () => {
    const n = parseSidenotes("a[^~a] b[^~a]\n\n[^~a]: note\n");
    expect(n).toHaveLength(1); expect(n[0].refs).toHaveLength(2);
  });
  it("ignores undefined refs and orphan definitions", () => {
    expect(parseSidenotes("a[^~missing]\n\n[^~orphan]: x\n")).toEqual([]);
  });
  it("does not consume regular footnotes", () => {
    expect(parseSidenotes("a[^1] b^[plain]\n\n[^1]: one\n")).toEqual([]);
  });
  it("reads multi-line definitions and dedents them", () => {
    const n = parseSidenotes("a[^~m]\n\n[^~m]: first\n    second\n\n    third\nnot part\n");
    expect(n[0].content).toBe("first\nsecond\n\nthird");
  });
  it("skips code fences, inline code and math", () => {
    const src = "```\n[^~a]\n```\n`[^~a]` $[^~a]$\n$$\n^[~b]\n$$\n\n[^~a]: x\n";
    expect(parseSidenotes(src)).toEqual([]);
  });
  it("handles CRLF and a final line without newline", () => {
    const n = parseSidenotes("a[^~x]\r\n\r\n[^~x]: ex");
    expect(n[0].content).toBe("ex");
  });
  it("handles nested brackets in inline notes", () => {
    expect(parseSidenotes("a^[~see [link](u) here]")[0].content).toBe("see [link](u) here");
  });
});
describe("marker", () => {
  it("honours a custom marker and ignores the default one", () => {
    const n = parseSidenotes("a[^sn-x] b[^~y]\n\n[^sn-x]: ex\n[^~y]: why\n", "sn-");
    expect(n.map(s => s.label)).toEqual(["x"]);
  });
  it("validates markers", () => {
    for (const ok of ["~", "sn-", "%", "@"]) expect(isValidMarker(ok)).toBe(true);
    for (const bad of ["", ">", "-", "+", "*", "#", "[", "^", "!", "|", "=", "`", "$", "\\", ":", "1", "a b", "x]", "123456789"]) expect(isValidMarker(bad)).toBe(false);
  });
});
describe("scanFootnoteRefs", () => {
  it("returns regular and sidenote refs in order, not definitions", () => {
    const t = scanFootnoteRefs("a[^1] b[^~x] c^[i] d^[~j]\n\n[^1]: o\n[^~x]: p\n");
    expect(t.map(r => [r.isSidenote, r.label])).toEqual([[false,"1"],[true,"x"],[false,null],[true,null]]);
  });
});
```

- [ ] **Step 2: Run the tests.** `npx vitest run tests/parse.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `parseSidenotes` and `scanFootnoteRefs` in `src/parse.ts`.** Approach:
  - First pass: compute excluded ranges (code, math).
  - Second pass: collect definitions into `Map<label, {content, def}>`.
  - Third pass: scan refs in order, assigning numbers on first sight of a defined label or an inline note.
  - Normalise `\r\n` → `\n` for matching, but report offsets in the original string.
- [ ] **Step 4: Run the tests.** `npx vitest run tests/parse.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -am "feat: sidenote parser"` (after `git add src/parse.ts tests/parse.test.ts`).

---

### Task 3: Layout engine core (cells and packing)

This is a port of `reference/sidenotes.js` `updateSidenotePositions` (lines ~301–565), minus the DOM. All coordinates are px relative to the column top.

**Files:**
- Create: `src/layout.ts` (MIT attribution header)
- Test: `tests/layout.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Band { top: number; bottom: number }
export interface LayoutNote { id: string; refTop: number; height: number }
export function buildCells(columnHeight: number, obstacles: Band[], spacing: number): Band[];
export function packCell(cell: Band, notes: LayoutNote[], spacing: number): Map<string, number>; // id -> top
```

Two departures from the original:
- `packCell` puts each note's default position at `clamp(refTop, cell.top, cell.bottom - height)`. The original's `+4` offset is dropped.
- `packCell` sorts notes by default position, then by `Number(id)`. It applies the original overlap pass, with `pushNotesUp` and the half-split `pushUpForce`, and then the bottom-overflow push.

- [ ] **Step 1: Write the failing tests**

```ts
describe("buildCells", () => {
  it("splits the column around padded, merged obstacles", () => {
    expect(buildCells(1000, [{ top: 200, bottom: 300 }, { top: 305, bottom: 400 }], 10))
      .toEqual([{ top: 0, bottom: 190 }, { top: 410, bottom: 1000 }]);
  });
  it("is one cell with no obstacles", () => {
    expect(buildCells(500, [], 10)).toEqual([{ top: 0, bottom: 500 }]);
  });
});
describe("packCell", () => {
  const cell = { top: 0, bottom: 1000 };
  it("aligns a lone note with its reference", () => {
    expect(packCell(cell, [{ id: "1", refTop: 100, height: 50 }], 10).get("1")).toBe(100);
  });
  it("splits an overlap between the two notes", () => {
    const p = packCell(cell, [{ id: "1", refTop: 100, height: 50 }, { id: "2", refTop: 120, height: 50 }], 10);
    expect([p.get("1"), p.get("2")]).toEqual([80, 140]);
  });
  it("pushes down only when blocked by the cell top", () => {
    const p = packCell(cell, [{ id: "1", refTop: 0, height: 50 }, { id: "2", refTop: 10, height: 50 }], 10);
    expect([p.get("1"), p.get("2")]).toEqual([0, 60]);
  });
  it("pushes up from the cell bottom", () => {
    expect(packCell({ top: 0, bottom: 100 }, [{ id: "1", refTop: 80, height: 50 }], 10).get("1")).toBe(50);
  });
});
```

- [ ] **Step 2: Run the tests.** `npx vitest run tests/layout.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `buildCells` and `packCell`** by porting the referenced lines.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/layout.ts tests/layout.test.ts && git commit -m "feat: port sidenotes.js cell building and packing"`

---

### Task 4: Priority admission, drift limit, and priority helpers

**Files:**
- Modify: `src/layout.ts`
- Create: `src/priority.ts`
- Test: `tests/layout.test.ts`, `tests/priority.test.ts`

**Interfaces:**
- Consumes: `buildCells`, `packCell`, `Band`, `LayoutNote` (Task 3); `ParsedSidenote` (Task 2).
- Produces:

```ts
// layout.ts
export interface LayoutInput { columnHeight: number; notes: LayoutNote[]; obstacles: Band[]; spacing: number; maxDrift: number; priority: string[] }
export interface LayoutResult { placed: Map<string, number>; collapsed: string[] } // collapsed in document order
export function layoutSidenotes(input: LayoutInput): LayoutResult;
// priority.ts
export function buildPriority(docOrder: string[], clicked: string | null, cursorNearest: string | null): string[];
export function nearestNoteId(notes: ParsedSidenote[], pos: number, window: SourceRange): string | null; // note whose refs[0] is closest to pos (distance to nearest edge), considering only refs[0] inside window; null if none
```

The admission algorithm, which the tests alone don't determine:

```
cells = buildCells(...); admitted = Map<cellIndex, LayoutNote[]>
for id in priority (ids missing from notes are skipped; notes missing from priority are appended in doc order):
  candidates = cells where height <= cell height and |clamp(refTop, cell.top, cell.bottom-height) - refTop| <= maxDrift,
               sorted by that distance
  for cell in candidates:
    trial = packCell(cell, admitted[cell] + [note], spacing)
    if every note in trial has |top - refTop| <= maxDrift: admitted[cell] = trial notes; break
  else: collapsed.push(id)
placed = union of final packCell results
```

- [ ] **Step 1: Write the failing tests** in `tests/layout.test.ts` (`describe("layoutSidenotes")`).
  - Shared setup: `const three = [{id:"1",refTop:100,height:50},{id:"2",refTop:110,height:50},{id:"3",refTop:120,height:50}]` with `spacing: 10`, `columnHeight: 1000`, `obstacles: []`.
  - `"places everything when drift is unlimited"`: `maxDrift: 1e9`, doc-order priority → `collapsed` is `[]`, and no two placed notes overlap (`a.top + 50 + 10 <= b.top` for consecutive notes).
  - `"collapses the lowest-priority note that would drift too far"`: `maxDrift: 30`, priority `["1","2","3"]` → `collapsed` is `["3"]`, and every placed note has `|top - refTop| <= 30`.
  - `"a promoted note displaces a neighbour"`: `maxDrift: 30`, priority `["3","1","2"]` → `collapsed` is `["2"]`, and `placed.has("3")`.
  - `"crowding does not move distant notes"`: `three` plus `{id:"4",refTop:600,height:50}`, `maxDrift: 30` → `placed.get("4")` is `600`.
  - `"a reference inside an obstacle goes to the nearest cell within drift"`:
    - notes `[{id:"1",refTop:250,height:50}]`, obstacles `[{top:200,bottom:300}]`, spacing `10`;
    - with `maxDrift: 50` → `collapsed` is `["1"]`;
    - with `maxDrift: 100` → `placed.get("1")` is `310`.
  - `"a note taller than every cell collapses"`: one note with `height: 2000` → `collapsed` is `["1"]`.
  - `"is deterministic"`: the same input twice gives deep-equal results.

  In `tests/priority.test.ts`:
  - `buildPriority(["1","2","3"], "3", "2")` equals `["3","2","1"]`;
  - `buildPriority(["1","2"], null, null)` equals `["1","2"]`;
  - `buildPriority(["1","2"], "2", "2")` equals `["2","1"]`;
  - `nearestNoteId` returns the closer of two refs inside the window, ignores a closer ref outside the window, and returns `null` when the window holds no refs.
- [ ] **Step 2: Run the tests.** `npx vitest run`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement `layoutSidenotes`** as above, and `buildPriority` / `nearestNoteId` in `src/priority.ts`.
- [ ] **Step 4: Run the tests.** `npx vitest run`. Expected: all PASS.
- [ ] **Step 5: Commit.** `git add src tests && git commit -m "feat: priority admission with drift limit"`

---

### Task 5: Settings, plugin shell, mode decision, MarginColumn, base styles

**Files:**
- Create: `src/settings.ts`, `src/mode.ts`, `src/column.ts`, `styles.css`
- Modify: `src/main.ts`
- Test: `tests/mode.test.ts`

**Interfaces:**
- Consumes: `layoutSidenotes`, `LayoutResult`, `Band` (Task 4).
- Produces:

```ts
// settings.ts
export interface SidenotesSettings { marker: string; side: "left" | "right"; noteWidth: number; makeRoom: boolean; prioritizeCursor: boolean; maxDriftLines: number; gap: number; maxNoteHeightPct: number }
export const DEFAULT_SETTINGS: SidenotesSettings; // values from Global Constraints
export class SidenotesSettingTab extends PluginSettingTab {}
// main.ts
export default class SidenotesPlugin extends Plugin {
  settings: SidenotesSettings;
  onSettingsChange(cb: () => void): () => void; // returns unsubscribe
  saveSettings(): Promise<void>;                 // persists, then calls every subscriber
}
// mode.ts
export type Mode = "wide" | "narrow";
export function decideMode(freeSpace: number, noteWidth: number, gap: number, isMobile: boolean): Mode; // wide iff !isMobile && freeSpace >= noteWidth + gap
// column.ts
export interface ColumnNote { id: string; number: number; content: string }
export class MarginColumn {
  constructor(host: HTMLElement, plugin: SidenotesPlugin, sourcePath: string, component: Component);
  readonly el: HTMLElement;                     // div.sidenote-column appended to host
  setNotes(notes: ColumnNote[]): void;          // create/reuse div.sidenote per id; re-render via MarkdownRenderer.render only when content changed
  measureHeights(): Map<string, number>;        // read phase only
  apply(result: LayoutResult): void;            // write phase only: style.top, toggles .is-collapsed (hidden)
  setMode(mode: Mode): void;                    // toggles .is-narrow on el; narrow hides the column
  setHighlighted(id: string | null): void;      // toggles .is-hovering
  onNoteClick: ((id: string) => void) | null;
  onNoteHover: ((id: string | null) => void) | null;
  destroy(): void;
}
```

Each note element is `div.sidenote > span.sidenote-number + div.sidenote-content`, at width `settings.noteWidth`. It gets `max-height: <maxNoteHeightPct>vh` (`vh` is an acceptable approximation), with `overflow-y: auto`. `.is-cut-off` (scrollHeight > offsetHeight + 2) adds a bottom fade, as in sidenotes.js.

CSS classes used by later tasks:
- `.sidenote-ref`: the superscript marker.
- `.sidenote-ref.is-collapsed`: dotted underline, `cursor: pointer`.
- `.sidenote-ref.is-hovering`, `.sidenote.is-hovering`: accent colour.
- `.sidenote-def`: muted definition line in the editor.
- `.sidenote-inline`: the narrow-mode expanded box, bordered with `--background-modifier-border`.

- [ ] **Step 1: Write the failing tests** for `decideMode`:
  - `(300, 240, 16, false)` → `"wide"`;
  - `(255, 240, 16, false)` → `"narrow"`;
  - `(256, 240, 16, false)` → `"wide"`;
  - `(9999, 240, 16, true)` → `"narrow"`.
- [ ] **Step 2: Run the tests.** `npx vitest run tests/mode.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `decideMode`, the settings and settings tab (one `Setting` per field; the drift setting is labelled "Max drift (lines)"), the `SidenotesPlugin` shell, `MarginColumn`, and `styles.css`.
- [ ] **Step 4: Verify.** `npx vitest run && npm run build`. Expected: tests PASS; the build has no type errors. Then `scripts/link-vault.sh`, open `test-vault`, enable the plugin. Expected: the settings tab shows eight settings with the defaults above, and changes persist across a reload.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat: settings, margin column controller, base styles"`

---

### Task 6: Reading view adapter

Use the selectors and the "Decision" recorded in `docs/superpowers/notes/obsidian-footnote-dom.md` (Task 1). Note content and numbering always come from `parseSidenotes(file text)`, never from the footnotes section DOM. Reading view may not have rendered that section yet.

**Files:**
- Create: `src/reading.ts`
- Modify: `src/main.ts` (register)

**Interfaces:**
- Consumes: `parseSidenotes`, `scanFootnoteRefs` (Task 2); `layoutSidenotes` (Task 4); `buildPriority` (Task 4); `decideMode` (Task 5); `MarginColumn`, `SidenotesPlugin` (Task 5).
- Produces: `export function registerReadingView(plugin: SidenotesPlugin): void`.

The behaviour, step by step:
1. **The post-processor** (`registerMarkdownPostProcessor`) uses `ctx.getSectionInfo(el)` to get that section's source. It runs `scanFootnoteRefs` on it and pairs the n-th rendered footnote ref in `el` with the n-th token.
   - For sidenote tokens, it replaces the ref's visible text with the sidenote number and adds class `sidenote-ref` plus `data-sidenote-id`.
   - Regular footnotes are untouched.
   - It hides footnote-list `li`s whose content belongs to a sidenote, and hides the footnotes section if every `li` is hidden.
2. **A `ReadingController` per `MarkdownView` in preview mode** is created on `layout-change` / `active-leaf-change` and destroyed when the leaf closes or leaves preview mode.
   - It owns one `MarginColumn` appended to `.markdown-preview-view` (positioned relative).
   - It re-parses the file on `vault.on("modify")` for that file.
   - It schedules layout via one `requestAnimationFrame` on: `MutationObserver` on `.markdown-preview-sizer` (childList, subtree), `ResizeObserver` on the view container, and settings change.
3. **The layout pass.** Mode comes from `decideMode(freeSpace, …)`, where `freeSpace` is the distance from the sizer's content edge to the view edge on the chosen side.
   - Read: ref tops from the first `[data-sidenote-id]` per id in the DOM (column-relative); obstacles from children of the sizer whose rect crosses into the column's horizontal span; note heights via `measureHeights()`.
   - Then compute `layoutSidenotes` with `maxDrift = maxDriftLines × parseFloat(getComputedStyle(sizer).lineHeight)`, `spacing = gap`, `priority = buildPriority(docOrder, clicked, null)`.
   - Write: `column.apply`, toggle `.is-collapsed` on refs whose id is in `collapsed` or not currently in the DOM.
   - Notes whose ref isn't rendered get no position and are hidden.
4. **Interactions** (Task 9 adds the narrow-mode expansion):
   - Hovering a ref ↔ note calls `setHighlighted` on both.
   - Clicking a `.sidenote-ref.is-collapsed` in wide mode sets `clicked = id` and re-runs layout.

- [ ] **Step 1: Implement `registerReadingView`** as described.
- [ ] **Step 2: Build and link.** `npm run build && scripts/link-vault.sh`. Expected: no type errors.
- [ ] **Step 3: Manual check, in Reading view, with a wide window and no sidebars.** Record pass/fail for each in the commit message body:
  - basic: three margin notes, numbered 1–3, level with their refs; the footnotes section is gone.
  - mixed: regular footnotes still at the bottom with their original numbers; `[^~a]` twice → both refs show `1`, one margin note; `[^~missing]` is literal; the code samples are literal.
  - obstacles: no note overlaps the wide table or image.
  - crowded: no overlaps; collapsed refs are underlined; clicking one swaps it into the margin.
  - Scroll to the bottom and back of a long note: notes stay aligned.
- [ ] **Step 4: Commit.** `git add -A && git commit -m "feat: reading view sidenotes"`

---

### Task 7: Live Preview reference widgets and definition styling

**Files:**
- Create: `src/editor-ranges.ts`, `src/editor.ts`
- Modify: `src/main.ts` (`registerEditorExtension`)
- Test: `tests/editor-ranges.test.ts`

**Interfaces:**
- Consumes: `ParsedSidenote`, `SourceRange`, `parseSidenotes` (Task 2).
- Produces:

```ts
// editor-ranges.ts
export interface RefRange { from: number; to: number; id: string; number: number }
export function hiddenRefRanges(notes: ParsedSidenote[], selection: SourceRange[]): RefRange[]; // refs not touched by any selection range (touch = overlap or shared edge)
export function definitionLineRanges(notes: ParsedSidenote[]): SourceRange[];
// editor.ts
export interface SidenoteEditorState { notes: ParsedSidenote[]; collapsed: Set<string>; expanded: Set<string>; mode: Mode; clicked: string | null }
export const sidenoteField: StateField<SidenoteEditorState>;
export const setCollapsed: StateEffectType<string[]>;
export const setMode: StateEffectType<Mode>;
export const toggleExpanded: StateEffectType<string>;
export const setClicked: StateEffectType<string | null>;
export function sidenotesEditorExtension(plugin: SidenotesPlugin): Extension;
```

How it behaves:
- `sidenoteField` re-parses on `docChanged` (the full doc; this is a later optimisation if profiling demands).
- Decorations are provided through `EditorView.decorations.from(field, …)`:
  - `Decoration.replace({ widget: RefWidget })` for each `hiddenRefRanges` entry, rendering `sup.sidenote-ref[data-sidenote-id]` with the number and `.is-collapsed` when `collapsed` has the id;
  - `Decoration.line({ class: "sidenote-def" })` on each definition line.
- The decorations are computed only in Live Preview. Check `state.field(editorLivePreviewField)` from `obsidian`; in source mode, return `Decoration.none`.
- `RefWidget.eq` compares id, number and the collapsed flag, so widgets aren't rebuilt needlessly.

- [ ] **Step 1: Write the failing tests:**
  - `hiddenRefRanges` hides a ref when the selection is elsewhere;
  - it reveals a ref when the cursor (`{from: p, to: p}`) is at the ref's `from`, at its `to`, or inside it;
  - it reveals a ref when a selection range overlaps it;
  - for a note with two refs and the cursor on one, it returns only the other;
  - `definitionLineRanges` returns `def` spans for ref notes and none for inline notes.
- [ ] **Step 2: Run the tests.** `npx vitest run tests/editor-ranges.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `editor-ranges.ts`, then `sidenoteField`, the effects, `RefWidget`, and `sidenotesEditorExtension` (field + decorations only for now).
- [ ] **Step 4: Verify.** `npx vitest run && npm run build && scripts/link-vault.sh`. Manual check in Live Preview, basic note:
  - refs show as superscript `1 2 3`;
  - moving the cursor onto one shows `[^~x]` source;
  - definition lines are muted;
  - typing near a ref has no lag, and the cursor doesn't jump over widgets;
  - switching to Source mode shows raw text.
- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat: live preview sidenote reference widgets"`

---

### Task 8: Live Preview margin layer and layout

**Files:**
- Modify: `src/editor.ts`

**Interfaces:**
- Consumes: `sidenoteField`, `setCollapsed`, `setMode` (Task 7); `MarginColumn` (Task 5); `layoutSidenotes`, `buildPriority`, `nearestNoteId` (Task 4); `decideMode` (Task 5).
- Produces: a `ViewPlugin` `sidenoteLayoutPlugin`, added inside `sidenotesEditorExtension`.

How it behaves:
- **Setup.** In the constructor, find the owning `MarkdownView` (`plugin.app.workspace.getLeavesOfType("markdown")`, matching `view.editor.cm === editorView`) to get `file.path` and a `Component` for `MarginColumn`. Append the column to `view.scrollDOM`, positioned beside `view.contentDOM`, on the side from settings.
- **Updates.** On `docChanged | viewportChanged | geometryChanged | selectionSet`, plus settings change and a `ResizeObserver` on `scrollDOM`, call `view.requestMeasure({ key: "sidenotes", read, write })`.
  - `selectionSet` only matters when `prioritizeCursor` is on. It is debounced 300 ms with `window.setTimeout`, then calls `requestMeasure`.
- **Rendering.** Render notes (`column.setNotes`) only for notes whose `refs[0]` lies within `view.viewport` expanded by one `scrollDOM.clientHeight` worth of lines.
  - Heights for non-rendered notes come from a cache keyed `${id}|${hash(content)}|${noteWidth}`; the default before first measure is two lines.
  - `hash` is any cheap string hash, e.g. FNV-1a.
- **read.**
  - `refTop = view.lineBlockAt(refs[0].from).top`, which is document-relative. Convert it to column-relative by adding `contentDOM.offsetTop` relative to the column's offset parent.
  - Obstacles are `contentDOM` descendants matching `table, img, .internal-embed, pre, .callout, .cm-embed-block` whose rect crosses the column's horizontal span. Convert their rects to column coordinates.
  - `measureHeights()`.
  - Mode is `decideMode(freeSpace, …)`, where `freeSpace` is the space between the `contentDOM` edge and the `scrollDOM` edge on the chosen side.
  - `cursorNearest = prioritizeCursor ? nearestNoteId(notes, head, { from: doc.line(max(1, cur - 3)).from, to: doc.line(min(doc.lines, cur + 3)).to }) : null`, where `cur` is the cursor's line number. That covers refs within ±3 lines of the cursor.
- **Hover.** Hovering a `.sidenote-ref` widget ↔ its margin note toggles `.is-hovering` on both (`column.setHighlighted`, plus the widget's DOM class).
- **write.** `column.apply(result)` and `column.setMode(mode)`. If collapsed or mode differ from the field, dispatch `setCollapsed` / `setMode` in a `queueMicrotask`. Never dispatch inside `write`.
- **Clicks.** Clicking a margin note is handled by Task 12 (edit in place); leave `column.onNoteClick` unset here.

- [ ] **Step 1: Implement `sidenoteLayoutPlugin`** as described.
- [ ] **Step 2: Build and link.** `npm run build && scripts/link-vault.sh`. Expected: no type errors.
- [ ] **Step 3: Manual check, Live Preview, wide window:**
  - basic/obstacles/crowded behave as in Task 6 step 3;
  - **edit-in-place:** typing a long sentence into a definition grows the margin note, and neighbours re-pack within ~1 frame of the pause;
  - crowded with "prioritize note at cursor" on: moving the cursor onto a collapsed ref's line swaps its note in after ~300 ms; arrowing quickly through doesn't flicker; with the setting off, nothing moves on cursor change;
  - scrolling a 2000-line note (make one by duplicating crowded 50×) stays smooth, and notes stay aligned when scrolling back;
- [ ] **Step 4: Commit.** `git add -A && git commit -m "feat: live preview margin layout"`

---

### Task 9: Narrow mode inline expansion (both views)

**Files:**
- Modify: `src/editor.ts`, `src/reading.ts`, `styles.css`

**Interfaces:**
- Consumes: `toggleExpanded`, `sidenoteField.expanded`, `mode` (Task 7); `ReadingController` (Task 6); `MarginColumn` (Task 5).
- Produces: no new exports.

How it behaves:
- Clicking a ref in narrow mode toggles its id in `expanded`. So does clicking a collapsed ref whose note can't be placed even at top priority, i.e. still in `collapsed` after a `clicked` relayout.
- **Editor.** For each expanded id, a block `Decoration.widget({ block: true, side: 1 })` sits at the end of the line containing `refs[0]` and renders `div.sidenote-inline` (content via `MarkdownRenderer.render`). It must come from the `StateField`, because block decorations can't come from a ViewPlugin.
- **Reading.** Insert `div.sidenote-inline` after the ref's closest block element (`p, li, td, blockquote`). Remove it on toggle.
- **Mode switches.** Switching from narrow to wide clears `expanded`. Wide to narrow hides the column.

- [ ] **Step 1: Implement** as described.
- [ ] **Step 2: Build and link.** `npm run build && scripts/link-vault.sh`.
- [ ] **Step 3: Manual check, both views.**
  - Open the right sidebar until the window is narrow: the margin hides and refs are clickable;
  - clicking a ref opens the note below its line, and clicking again closes it;
  - two notes can be open at once;
  - widening the window restores the margin and closes the inline notes;
  - the cursor can move past an inline box with the arrow keys in Live Preview.
- [ ] **Step 4: Commit.** `git add -A && git commit -m "feat: narrow-mode inline sidenotes"`

---

### Task 10: "Make room" setting, left-side support, README

**Files:**
- Modify: `src/editor.ts`, `src/reading.ts`, `styles.css`, `src/main.ts`
- Create: `README.md`

**Interfaces:**
- Consumes: `SidenotesSettings` (Task 5), both adapters.
- Produces: no new exports.

How it behaves:
- Each adapter toggles `has-sidenotes` on its view's container (`.markdown-source-view` / `.markdown-preview-view`) when the note has ≥ 1 sidenote.
- The plugin sets `--sidenotes-reserve: calc(<noteWidth>px + <gap>px * 2)` on `document.body` and toggles body classes `sidenotes-make-room` and `sidenotes-left`.
- CSS: `.sidenotes-make-room .has-sidenotes .cm-sizer, .sidenotes-make-room .has-sidenotes .markdown-preview-sizer` gets `padding-right` (or `padding-left` with `.sidenotes-left`) of `var(--sidenotes-reserve)`, plus `max-width` adjusted so readable line width still applies to the text.
- Left side mirrors the column placement and the free-space calculation in both adapters.
- README: syntax table and fallback behaviour (copy the spec's Syntax section), settings, a credit to sidenotes.js by Said Achmiz (MIT), and the publishing note from the spec's "Later".

- [ ] **Step 1: Implement** as described.
- [ ] **Step 2: Verify.** `npx vitest run && npm run build && scripts/link-vault.sh`. Manual check:
  - with sidebars open (narrow mode) turn "Make room" on → the margin appears and the text column narrows, only in notes with sidenotes; a note without sidenotes is unchanged;
  - set Margin side to Left → the notes move to the left in both views, and the layout behaves the same;
  - turning everything back to defaults restores the original look.
- [ ] **Step 3: Commit.** `git add -A && git commit -m "feat: make-room setting, left margin, README"`

---

### Task 11: Both margins (overflow and alternate)

This is a user request from 2026-11-27. See the spec's "Margin side" row.

**Files:**
- Modify: `src/layout.ts`, `src/settings.ts`, `src/reading.ts`, `src/editor.ts`
- Test: `tests/layout.test.ts`

**Interfaces:**
- Consumes: `layoutSidenotes`, `LayoutInput`, `LayoutResult` (Task 4); `columnGeometry` (Task 6); `MarginColumn` (Task 5).
- Produces:

```ts
// layout.ts
export type Side = "left" | "right";
export interface ColumnsInput {
  columnHeight: number; notes: LayoutNote[]; spacing: number; maxDrift: number; priority: string[];
  sides: Side[];                       // sides with room, main side first; length 1 or 2
  obstacles: Record<Side, Band[]>;
  alternate: boolean;
}
export interface ColumnsResult { placed: Map<string, { side: Side; top: number }>; collapsed: string[] } // collapsed in doc order
export function layoutColumns(input: ColumnsInput): ColumnsResult;
export function resultForSide(r: ColumnsResult, side: Side): LayoutResult; // ids not placed on `side` are listed as collapsed
// settings.ts
side: "right" | "left" | "alternate"; overflow: boolean   // amended 2026-11-28 (user): overflow is a toggle for Right/Left
```

The algorithm:
1. Assign notes to columns.
   - Overflow (`alternate: false`): every note goes to `sides[0]`.
   - Alternate: the note at document index i goes to `sides[i % sides.length]`.
2. Lay out each column with `layoutSidenotes`, using that column's notes, its own obstacles, and `priority` filtered to those notes.
3. If there are two sides, re-lay out each column with its own notes plus the notes the *other* column collapsed. Its own notes keep priority: priority is its own filtered priority, then the other column's collapsed notes in document order. A note placed by both passes keeps its first placement.
4. A note is collapsed only if no column placed it.

**Mode and geometry, per adapter:**
- Compute `columnGeometry` for each side the setting allows ("both-*" means both).
- `sides` is the allowed sides whose free space is ≥ noteWidth + gap. In the "both" modes the right side is the main side.
- If `sides` is empty, the view is in narrow mode.
- Each adapter keeps one `MarginColumn` per side.
  - Both columns get all notes from `setNotes`.
  - Heights are measured from the right column, or the left one if right is absent; the widths are equal.
  - Each column gets `apply(resultForSide(r, side))`.

**Make room, per mode.** The user asked on 2026-11-28 that make-room move the text as little as possible. Task 10's CSS is built on that: the far side gets padding `p = clamp(0, W − L − R, R)`.
- **Right / Left (Task 10):** reserve one side. The text stays centred while the margin fits, then slides toward the far side, then narrows.
- **Both, overflow:** reserve the **right side only**, exactly as in Right mode. The left margin is used only when it already has room. Rationale: overflow is about crowding, and reserving the left in every note with sidenotes would narrow text that usually doesn't need it. Rejected: reserving the left only when the right column actually collapses notes. The reservation changes the line wrapping, which moves the refs, which can flip the decision, so it is a layout feedback loop.
- **Both, alternate:** reserve **both sides**. Both get padding R and the box is `L + 2R` wide, centred. The text stays centred while both margins fit, then narrows symmetrically. Sliding it would starve one side, so it doesn't slide.
- Implementation: in `applyBodyClasses`, `sidenotes-left` is set for Left only, and a new `sidenotes-both` is set for Both, alternate. Add one CSS rule pair for `.sidenotes-make-room.sidenotes-both`, with and without readable line width. Both, overflow needs no new CSS (it is the Right rule).
- Manual check addition: with make-room on and the window narrowing, overflow mode behaves like Right. Alternate mode keeps the text centred and narrows it from both sides.

- [ ] **Step 1: Write the failing tests** in `describe("layoutColumns")`. Shared setup: `three` from Task 4, plus `spacing: 10`, `columnHeight: 1000`, `maxDrift: 30`, and no obstacles.
  - `sides: ["right"]`, `alternate: false`: same placed tops and collapsed list as `layoutSidenotes` (`collapsed` = `["3"]`).
  - `sides: ["right","left"]`, `alternate: false`: notes 1 and 2 are on the right, note 3 is on the left at top 120, and `collapsed` is `[]`.
  - `sides: ["right","left"]`, `alternate: true`: note 1 is right at 80, note 3 is right at 140 (packed together), note 2 is left at 110, and `collapsed` is `[]`.
  - An obstacle `{top:90,bottom:200}` on the right only, with `sides: ["right","left"]`, `alternate: false`: every note is placed on the left.
  - `resultForSide` lists notes placed on the other side as collapsed.
- [ ] **Step 2: Run the tests.** `npx vitest run tests/layout.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `layoutColumns` and `resultForSide`. Add the setting option with dropdown labels "Right", "Left", "Both — overflow to the other side" and "Both — alternate sides". Make both adapters use per-side columns.
- [ ] **Step 4: Verify.** `npm test && npm run build`. Then the manual check in both views, with a wide window and no sidebars, on the crowded note:
  - With "Both — overflow", notes the right margin can't fit appear on the left.
  - With "Both — alternate", notes alternate sides.
  - In neither mode do notes overlap.
- [ ] **Step 5: Commit.** `git add src tests && git commit -m "feat: use both margins (overflow / alternate)"`

---

### Task 12: Edit sidenotes in the margin (Live Preview)

This is a user request from 2026-11-27. See the spec bullet "Editing a margin note in Live Preview".

**Files:**
- Create: `src/edit-note.ts`
- Modify: `src/column.ts`, `src/editor.ts`, `styles.css`
- Test: `tests/edit-note.test.ts`

**Interfaces:**
- Consumes: `ParsedSidenote`, `SourceRange`, `parseSidenotes` (Task 2); the Live Preview layout plugin (Task 8).
- Produces:

```ts
// edit-note.ts (pure)
export function noteContentRange(note: ParsedSidenote, src: string, marker: string): SourceRange;
  // ref: from just after "[^<marker><label>]:" plus following spaces on the def's first line, to def.to
  // inline: from just after "^[<marker>" to just before the closing "]"
export function contentToSource(note: ParsedSidenote, text: string): string;
  // ref: "\n" → "\n    " (indented continuation); trailing blank lines dropped
  // inline: newlines → single spaces
// column.ts
beginEdit(id: string, text: string, onInput: (text: string) => void, onEnd: () => void): void; // contentEl → <textarea class="sidenote-editor">, auto-grows, focused
endEdit(): void;                                                                                   // restores rendered content
readonly editingId: string | null;
```

How it behaves:
- Clicking a margin note in Live Preview calls `beginEdit` with `note.content`.
- On each input, dispatch `{ changes: { ...noteContentRange(current note, doc, marker), insert: contentToSource(note, text) } }` to the editor. Look up the current note by id from `sidenoteField` *after* the previous change, so the ranges stay current.
- Pressing Escape or blurring the box calls `endEdit`.
- While `editingId` is set:
  - `setNotes` skips re-rendering that note;
  - layout keeps its previous top. Pass it to `layoutSidenotes` as top priority, with the measured height of the textarea.
- The textarea shares the note's font, using Obsidian variables only.

- [ ] **Step 1: Write the failing tests** in `tests/edit-note.test.ts`, for both the default marker and the `"sn-"` marker:
  - `noteContentRange` returns exactly the text after `[^~x]: ` for a one-line def;
  - it covers continuation lines for a multi-line def;
  - it returns the inner text of `^[~inline text]`;
  - `contentToSource` indents new lines for ref notes and flattens them for inline notes;
  - a round trip holds: replacing `noteContentRange` with `contentToSource(note, "new\ntext")` and re-parsing gives the content `"new\ntext"` for a ref note.
- [ ] **Step 2: Run the tests.** `npx vitest run tests/edit-note.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `edit-note.ts`, then `beginEdit`/`endEdit` and the Live Preview wiring.
- [ ] **Step 4: Verify.** `npm test && npm run build`. Then the manual check in Live Preview:
  - clicking a margin note shows its raw text in a box in the margin;
  - typing updates the definition line at the bottom live;
  - Cmd+Z undoes margin edits;
  - Escape or clicking away renders the note;
  - editing an inline note updates `^[~…]` in the text;
  - the box doesn't jump while typing.
- [ ] **Step 5: Commit.** `git add src tests styles.css && git commit -m "feat: edit sidenotes in the margin"`

