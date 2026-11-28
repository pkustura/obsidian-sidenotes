# Obsidian Sidenotes — Design

Date: 2026-11-27
Status: Draft, awaiting approval

## Intent

An Obsidian plugin that shows notes in the margin beside the line that references them, in the style of Tufte CSS / gwern.net sidenotes. The user wants this **while writing (Live Preview)** and **while reading (Reading view)**. To a reader a sidenote is functionally a footnote, just more convenient: you glance sideways instead of jumping to the bottom of the page.

Because sidenotes are "just more convenient footnotes", the markdown syntax must **degrade to an ordinary footnote** in any other markdown renderer. That keeps files portable and leaves the door open to publishing later.

The layout behaviour is ported from `sidenotes.js` (Said Achmiz, MIT; in this repo). The file itself can't be reused directly: it depends on gwern.net infrastructure (`GW.notificationCenter`, `Notes`, `GWLog`, transclusion, `#markdownBody`, Pandoc footnote HTML).

## Goals

- Sidenotes render in the margin in **Live Preview** and **Reading view**.
- Sidenotes never overlap one another, and they avoid wide elements that intrude into the margin. This uses the sidenotes.js placement algorithm.
- When there isn't room in the margin, notes collapse to a clickable number that expands the note inline below its line.
- Footnote-compatible syntax that falls back to a normal footnote elsewhere.
- Sidenotes are opt-in per note. Plain `[^1]` footnotes keep working unchanged in the same file.
- Settings: margin side, note width, and "make room for sidenotes".

## Non-goals (for now)

- Publishing / export support. This is a stretch goal; see "Later".
- gwern.net features with no Obsidian equivalent: transclusion, URL-hash targeting and scroll-to, `.margin-note` elements, using both the left and right columns at once.
- Converting existing regular footnotes into sidenotes.

## Anti-goals (failure even if it "works")

- Typing becomes laggy, or the cursor jumps or misbehaves, because of the plugin's decorations.
- Sidenote markup breaks portability: a file using sidenotes renders as garbage elsewhere.
- Notes are hidden most of the time in typical window setups and the user can't do anything about it. The "make room" setting is the escape hatch.
- The plugin silently changes how notes *without* sidenotes look.

## Syntax

| Form | Source | Fallback elsewhere |
|---|---|---|
| Reference | `text[^~label] more text` plus a definition line `[^~label]: note text` anywhere in the file | Normal footnote with label `~label` |
| Inline | `text^[~note text] more text` | Normal inline footnote (Obsidian, Pandoc) whose text starts with `~` |

- The **marker** (default `~`) marks a footnote as a sidenote. It is configurable (see Settings). The examples here use the default.
- **Why not `>`:** `>` was the first choice, but it starts a blockquote even without a following space. In Live Preview, Obsidian rendered `[^>a]:` definition lines as blockquotes (verified 2026-11-27), and an inline note's text would quote wherever it is shown on its own. `~` has no meaning on its own in markdown. It only matters doubled (`~~strike~~`) or tripled at the start of a line (a code fence).
- **Marker validation:** a marker is 1–8 characters, with no whitespace or `]` anywhere in it. It must not start with a digit or with any of these characters, which are significant at the start of markdown text: greater-than, hyphen, plus, asterisk, hash, `[`, caret, exclamation mark, pipe, equals, backtick, dollar, backslash, colon. Invalid input is rejected in the settings tab, and the previous value is kept.
- **The marker belongs to the vault:** changing it makes existing sidenotes render as plain footnotes until they are edited. The setting's description says so.
- The inline form is `^[~…]` (marker inside the brackets), so it is a valid inline footnote everywhere that supports them.
- Definitions may span multiple lines using standard footnote continuation (an indented following line). Note content is rendered as markdown (links, emphasis, inline code, math).
- **Numbering:** sidenotes get their own sequence (1, 2, 3…) in order of first reference in the document, independent of regular footnotes. The reference renders as a superscript number, and the note in the margin begins with the same number.
- An undefined `[^~label]` renders as plain text and is not counted. This matches Obsidian's handling of a missing footnote definition.

## Approaches considered

1. **Script-positioned margin layer (chosen).** An absolutely positioned layer beside the text in each view. A shared layout module computes note positions from reference positions, note heights and obstacles, porting sidenotes.js. *Trade-off:* the most code, and the editor's viewport virtualization means positions must be recomputed on scroll and edit.
2. **CSS-only float (Tufte CSS).** Notes are inserted next to references and floated into the margin with a negative margin. *Rejected:* nothing prevents overlap, and CodeMirror mis-measures lines containing floated content, which causes cursor and height glitches in Live Preview.
3. **Separate side panel (an Obsidian `ItemView`) scrolled in sync.** *Rejected:* robust, but notes aren't beside the text, which misses the point.

The user picked **1**.

## Architecture

Four units with narrow interfaces:

### 1. Parser (`src/parse.ts`), pure

Input: markdown source text. Output: an ordered list of sidenotes `{ number, label | null, refFrom, refTo, content, defFrom?, defTo? }` covering both forms. It skips code blocks, inline code and math. Regular footnotes are ignored. Unit-tested.

### 2. Layout engine (`src/layout.ts`), pure, a port of `updateSidenotePositions`

Input:
- `column: { height }`
- `notes: [{ id, refTop, height }]`, in document order (`refTop` is relative to the column top)
- `obstacles: [{ top, bottom }]`, vertical bands where something wide occupies the margin
- `spacing`
- `maxDrift`: the furthest a note may sit from its reference
- `priority: id[]`: the order in which notes claim margin space (see "Collapsing and swapping")

Output: `{ placed: Map<id, top>, collapsed: id[] }`

The algorithm, ported from sidenotes.js lines ~301–565:
1. Pad the obstacles by `spacing`, then sort and merge them. The column bottom is also an obstacle.
2. Build layout cells from the gaps between obstacles.
3. Assign each note to the fitting cell (`room >= height`) that minimises vertical distance plus crowdedness.
4. Within each cell, set every note to its default position (aligned with its reference, at least the cell top). Then resolve overlaps with the push-up/push-down pass, and push notes up from the cell bottom.

Changes from the original:
- Single column only, so horizontal distance is dropped.
- **Priority-ordered admission with a drift limit.** Notes are admitted one at a time in `priority` order. Each candidate is tentatively added to its cell, and that cell is re-packed (steps 3–4). If any admitted note in the cell would end up more than `maxDrift` from its reference, the candidate is rejected and goes to `collapsed`. Notes already admitted keep their spots. The cost is roughly O(n²) per cell, but cells are small.
  - The drift limit bounds cascades: one new note can only shift neighbours within `maxDrift`, so distant notes never reshuffle.
  - It replaces the original's behaviour of removing *all* sidenotes when one doesn't fit.
- The final positions are still computed in document order within each cell, so admitted notes never cross each other.

Unit-tested with synthetic inputs, no DOM.

### 3. View adapters

Each adapter finds references, renders note elements, measures them, calls the layout engine and applies `top` values. They share a `SidenoteRenderer` that builds a note element from markdown via `MarkdownRenderer.render`.

**Live Preview (`src/editor.ts`).** A CodeMirror 6 `ViewPlugin` plus a `StateField` for decorations.
- References become `Decoration.replace` widgets showing the superscript number, except when the cursor or selection touches the reference. Then the raw source shows, matching how Obsidian treats links and footnotes. Inline-form references hide their whole `^[~…]` span the same way.
- Definition lines stay visible and editable as source, styled muted (`.sidenote-def`). This matches how Obsidian shows footnote definitions in Live Preview.
- The margin layer is a `div.sidenote-column` appended to `view.scrollDOM`, positioned beside `view.contentDOM`.
- Reference positions come from `view.lineBlockAt(pos).top` plus the in-line offset from `coordsAtPos` when available. `lineBlockAt` gives estimated heights for lines outside the rendered viewport, so layout stays stable while scrolling.
- Notes are rendered only for references within the viewport ± one screen. Each note's height is cached by `(number, content hash, width)` so off-screen notes still take up space in layout.
- Layout runs in CodeMirror's measure cycle (`view.requestMeasure`). It is triggered on doc change, viewport change, geometry change and settings change. Read DOM in `read`, write `top` in `write`, and never both in the same phase.
- Obstacles are rendered elements inside `contentDOM` whose bounding rect extends into the margin column: wide tables, images, embeds, `pre`, callouts with negative margins.

**Reading view (`src/reading.ts`).** `registerMarkdownPostProcessor`.
- Reference form: Obsidian renders `[^~label]` as a normal footnote (`sup.footnote-ref` → `section.footnotes li`). The post-processor finds footnote refs whose label starts with the marker (verified: Obsidian exposes the label as `data-footref` on `a.footnote-link`). It moves their content into the margin layer, hides the corresponding `li` (and hides the footnotes section if it ends up empty), and renumbers in the sidenote sequence.
- Inline form: `^[~…]` renders as an Obsidian inline footnote. Obsidian gives inline footnotes `data-footref="[inlineN"`, so it is identified by aligning with the source (`scanFootnoteRefs`) and by the content starting with the marker. The leading marker is stripped.
- The margin layer is appended to the reading view's scroll container (`.markdown-preview-view`). Reading view renders sections lazily, so layout re-runs when sections are added or removed (`MutationObserver` on the sizer) and on resize. It is debounced to one `requestAnimationFrame`.

> **Verified 2026-11-27 (Reading view):** Obsidian accepts marker characters in footnote labels. The reference renders as `sup.footnote-ref > a.footnote-link[data-footref="~label"]`. A repeated reference gets id `fnref-N-1-…`. Definitions are `section.footnotes li[id="fn-N-…"]`. Inline footnotes have `data-footref="[inlineN"`. An undefined reference renders as plain text.

### 4. Plugin shell and settings (`src/main.ts`, `src/settings.ts`)

| Setting | Default | Effect |
|---|---|---|
| Sidenote marker | `~` | The character(s) after `[^` / `^[` that mark a sidenote. Validated as above |
| Margin side | Right | Right, Left, or **Alternate** (notes alternate right, left, right in document order; a note that doesn't fit on its side tries the other side). Added 2026-11-27 at the user's request; reshaped 2026-11-28 (user) from four dropdown values into this dropdown plus the toggle below. With "Make room" on, Right/Left reserve their side only (also with overflow), and Alternate reserves both and keeps the text centred |
| Overflow to the other side | Off | Right/Left only (hidden for Alternate, which always does this): a note that would collapse in the main margin tries the opposite margin first. Saved "both-overflow" migrates to Right + overflow, "both-alternate" to Alternate |
| Note width | 240px | Width of the sidenote column |
| Make room for sidenotes | Off | When on, notes containing sidenotes reserve the margin, moving the text as little as possible: no change while the margin already fits, then the text slides toward the other side, then it narrows (user, 2026-11-28) |
| Prioritize note at cursor | On | Live Preview only. The note whose reference is nearest the cursor gets priority (see below). Turn off if rearranging while moving the cursor is distracting |
| Max drift | 10× line height (raised from 1.5 after testing: 1.5 collapsed too often) | `maxDrift`: how far a note may be pushed from its reference before it collapses instead |
| Minimum gap | 16px | `spacing` in layout (sidenotes.js used 60 for its site; tighter suits Obsidian) |
| Long-note max height | 50% of view height | Notes taller than this are cut off and scroll, with a fade "more" indicator (sidenotes.js `.cut-off` behaviour) |

The setting changes apply live to open views.

## Behaviour details

- **Wide mode vs narrow mode** is decided per view, not by a global media query. If the free space beside the content (in the chosen side) is at least note width + gap, the view is in wide mode and notes are in the margin, always visible. Otherwise it's in narrow mode. Mode is re-checked on resize, sidebar toggle, and settings change (a `ResizeObserver` on the view container).
- **Narrow mode:** references show only the superscript number, styled as clickable. Clicking toggles the note open inline, directly below the line containing the reference. In Live Preview this is a block widget after that line; in Reading view a `div` after the containing block. Click again to close. Open/closed state is kept per note for the life of the view. (In wide mode, collapsed notes swap into the margin instead; see below.)
- **Collapsing and swapping (wide mode).** When the margin is crowded, some notes collapse to their number: the ones layout couldn't admit within the drift limit.
  - **Look:** a collapsed reference gets a visual cue (e.g. a dotted underline) so it reads as "tucked away", not missing.
  - **Priority order:**
    1. The note the user last clicked, if any.
    2. The note nearest the cursor, if "Prioritize note at cursor" is on and the view is Live Preview.
    3. Every other note, in document order (top to bottom).
  - **Clicking a collapsed number** makes that note the clicked note, and layout runs again. It takes the margin spot, and whichever nearby note no longer fits collapses. Clicking that one swaps them back. The click priority lasts until another note is clicked or the view closes.
  - **A note too tall to fit near its line, even at top priority,** opens inline below its line, as in narrow mode.
  - **Cursor priority is debounced** (~300ms after the cursor settles on a new line), so arrowing through a crowded passage doesn't flicker. It only changes anything when the note near the cursor would otherwise be collapsed. In uncrowded text nothing moves. (Builder's call on the exact delay.)
- **Hover link:** hovering a reference highlights its note and vice versa (the sidenotes.js `highlighted` / `hovering` classes).
- **Editing a margin note in Live Preview** (user request, 2026-11-27): clicking a margin note turns it into an editable text box in place, showing the raw note text after its number.
  - Every edit is written straight back to the source, so it lands in the same undo history as normal typing:
    - a reference note writes to its definition text after `[^~label]: `, and new lines become indented continuation lines;
    - an inline note writes to the text between `^[~` and `]`, where new lines aren't allowed.
  - Escape, or clicking outside the box, ends editing and the note renders again.
  - While a note is being edited, its layout position is frozen, so the box doesn't jump as it grows.
  - Reading view margin notes stay read-only.
- **Mobile:** always narrow mode.
- **Source mode** (Live Preview off): no rendering, raw markdown only, matching how Obsidian treats footnotes there.
- **Styling:** uses Obsidian CSS variables (`--text-muted`, `--font-smaller`, `--background-modifier-border`) so it fits every theme. Light/dark mode comes for free.

## Constraints

- Obsidian plugin API plus CodeMirror 6 as bundled by Obsidian; TypeScript with the standard esbuild sample-plugin setup.
- No runtime dependencies beyond `obsidian` and the `@codemirror/*` packages Obsidian provides.
- MIT; keep attribution to Said Achmiz / sidenotes.js in the layout module header and the README.
- Performance: layout must stay cheap on a long note (hundreds of sidenotes). It only measures DOM for notes near the viewport, and it relies on cached heights for the rest.

## Testing

- Parser and layout engine: unit tests (vitest) covering both syntaxes, code-block exclusion, numbering, overlap resolution, obstacles, drift-limit collapsing, priority swaps (a promoted note displaces the right neighbour), and cascade containment (adding a note never moves notes beyond `maxDrift`).
- Views: manual test vault (`test-vault/`) with sample notes: dense sidenotes, long notes, wide tables/images, mixed with regular footnotes, narrow window. Plus a checklist run in Obsidian for each view and mode.

## Later (stretch)

- **Publishing:** files already fall back to footnotes anywhere. For real sidenotes when published:
  - Obsidian Publish doesn't run plugins, but a site with a custom domain can load `publish.js`/`publish.css`, and the Reading-view adapter could likely be adapted to that.
  - Alternatively, a Pandoc filter or a static-site plugin.

## Left to the builder

- Exact CSS: marker style, fade indicator, the narrow-mode inline box.
- File layout beyond the four units named above.
- Choosing debounce intervals and the height-cache invalidation details.
- How "make room" interacts with readable line width off: likely just reserve the margin with padding on the content.
