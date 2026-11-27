# Obsidian footnote DOM — findings (2026-11-27)

The human partner gathered these in the test vault, plugin disabled, note "Sidenotes mixed footnotes", using `>` as the marker at the time.

## Does a marker-prefixed label render as a footnote?

Yes, in Reading view. `[^>a]` renders as a normal footnote with label `>a`. An undefined `[^>missing]` renders as plain text.

## Reference DOM (Reading view)

```html
<sup class="footnote-ref" data-footnote-id="fnref-2-b8165dc38df762a0" id="fnref-2-b8165dc38df762a0">
  <a class="footnote-link" href="#fn-2-b8165dc38df762a0" data-footref=">a" …>[2]</a></sup>
```

- `a.footnote-link[data-footref]` holds the source label. That's how sidenote refs are identified.
- A repeated reference: `id="fnref-2-1-…"`, text `[2-1]`, same `href="#fn-2-…"`.
- Numbering is one sequence across all footnotes, in order of reference.

## Inline footnotes

```html
<a class="footnote-link" href="#fn-3-…" data-footref="[inline2">[3]</a>
```

Inline footnotes carry `data-footref="[inlineN"`, not their content. They are matched by alignment with `scanFootnoteRefs` over the section source (`ctx.getSectionInfo`).

## Definitions

```html
<section class="footnotes"><hr><ol>
  <li data-footnote-id="fn-1-…" data-line="-4" id="fn-1-…" dir="auto"><p>A regular footnote definition.<a class="footnote-backref footnote-link" href="#fnref-1-…">↩︎</a></p></li>
```

## Live Preview

- The definition lines `[^>a]: …` rendered as **blockquotes**. This was the reason for changing the marker.
- `[^1]` and `[^>a]` refs rendered as footnotes.
- The DOM wasn't captured.

## Decision

The native footnote DOM is usable in Reading view: identify refs by `data-footref` starting with the marker, and inline refs by source alignment.

The marker changes from `>` to a configurable marker, default `~`.

Still to check in Task 6/7 with `~`:
- Live Preview definition-line rendering;
- whether Reading view section divs get recycled on scroll.
