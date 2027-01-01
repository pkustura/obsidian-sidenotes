# Live Sidenotes

Tufte-style sidenotes in the margin of Obsidian notes, in both **Live Preview** and **Reading view**. The syntax is ordinary footnote syntax with a marker, so files still read as normal footnotes anywhere else. Notes can go in the right margin, the left, or both, and you can optionally choose the margin note by note.

![Editing a sidenote in the margin and adding a new one, with notes alternating between both margins](https://raw.githubusercontent.com/pkustura/obsidian-sidenotes/main/docs/media/edit.gif)

*Click a margin note to edit it in place; type a new `[^~label]` and its definition is created for you. Shown here with notes alternating between both margins.*

## Installation

- **From Obsidian:** Settings → Community plugins → Browse → search for "Live Sidenotes" → Install → Enable.
- **Manually:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/pkustura/obsidian-sidenotes/releases/latest) into `<your vault>/.obsidian/plugins/sidenotes/`, then reload Obsidian and enable "Live Sidenotes".

Desktop only for now; mobile support will follow after testing.

## Syntax

| Form | Source | Fallback elsewhere |
|---|---|---|
| Reference | `text[^~label] more text` plus a definition line `[^~label]: note text` anywhere in the file | Normal footnote with label `~label` |
| Inline | `text^[~note text] more text` | Normal inline footnote (Obsidian, Pandoc) whose text starts with `~` |

- The marker (default `~`) is configurable. Changing it makes existing sidenotes render as plain footnotes until you edit them.
- **Choosing the margin per note (optional):** turn on "Left and right markers" in the settings, then use `{` for the left margin and `}` for the right: `^[{note text]`, `[^}label]`. Both characters are configurable. These notes always stay on their side; if they don't fit there, they collapse. Notes marked `~` still follow the Margin side setting.
- With those markers on, any footnote that starts with one becomes a sidenote. To keep an inline footnote plain, put a backslash first: `^[\{a, b} is a set]`. To start a sidenote's text with a marker character, just type it after the marker: `^[{{a, b} is a set]`. If one marker extends another (such as `~` and `~<`), separate them with a backslash: `^[~\<text]`. Editing in the margin adds it for you.
- Definitions may span several lines using standard footnote continuation (indent the following lines). Note content is rendered as markdown.
- Sidenotes are numbered 1, 2, 3… in order of first reference, independently of regular footnotes.
- An undefined `[^~label]` renders as plain text.

## Behaviour

- When there is room, notes sit in the margin level with their reference. They are pushed apart so they never overlap, and they flow around tables, images, code blocks and embeds.
- When the margin is crowded, notes that would drift too far from their reference collapse: the reference number gets a dotted underline. Click it to bring that note into the margin. If it still can't fit, a second click opens it inline.
- In Live Preview, the note nearest the cursor gets priority (optional).
- When the window is too narrow for the margin, every reference becomes clickable and opens its note in a box below the line.
- **Editing in Live Preview:** click a margin note (or an opened box below a line) to edit its text in place. Every keystroke is written straight to the note's source, so Cmd+Z works as usual; Escape or clicking away ends editing. The note stays put while you edit. Definition lines show the note's number; put the cursor on it to see the raw `[^~label]:`.

## Settings

| Setting | Default | |
|---|---|---|
| Sidenote marker | `~` | Characters after `[^` / `^[` that mark a sidenote |
| Left and right markers | Off | Choose the margin note by note with two more markers |
| Left margin marker | `{` | Marks a sidenote for the left margin |
| Right margin marker | `}` | Marks a sidenote for the right margin |
| Create definitions automatically | On | After typing a new `[^~label]` and moving on, add an empty definition in order among the others |
| Margin side | Right | For notes without a left or right marker: Right, Left, or Alternate (both margins, alternating in order) |
| Overflow to the other side | Off | Right/Left: notes that don't fit try the opposite margin before collapsing |
| Note width | 240 px | Width of the sidenote column |
| Make room for sidenotes | Off | Narrow the text column so the margin always fits, only in notes that have sidenotes |
| Prioritize note at cursor | On | Live Preview only |
| Max drift (lines) | 10 | How far a note may be pushed from its reference before it collapses |
| Minimum gap | 16 px | Space between notes |
| Long-note max height | 50 % | Taller notes are cut off and scroll |

## Development

```sh
npm install
npm run build          # main.js
npm test               # vitest
npm run lint           # Obsidian's recommended ESLint rules
scripts/link-vault.sh  # link the build into test-vault/ for manual testing
```

Releases: bump `version` in `manifest.json`, `package.json` and `versions.json`, then push a tag equal to the version (e.g. `1.0.1`). The workflow builds, tests and drafts a GitHub release with the three plugin files; publish the draft.

## Publishing (later)

Files already fall back to footnotes anywhere. For real sidenotes when published: Obsidian Publish doesn't run plugins, but a site with a custom domain can load `publish.js`/`publish.css`, and the Reading-view adapter could likely be adapted to that. Alternatively, a Pandoc filter or a static-site plugin.

## Credits

The layout algorithm is ported from sidenotes.js (see [gwern.net/sidenote](https://gwern.net/sidenote)) by Said Achmiz, used under the MIT license (see `THIRD_PARTY_NOTICES.md` and `reference/sidenotes.js`).
