# Sidenotes mixed footnotes

Regular footnotes and sidenotes share a document, and each should keep its own numbering. This sentence has a regular footnote.[^1] The next has a sidenote.[^~a] After that comes an inline regular footnote^[This one is a plain inline footnote.] followed by an inline sidenote^[~This one goes in the margin.  \] \] \] \] \]] in the same paragraph.

The same sidenote can be referenced twice, as here[^~a] where we point back at the first one. Another regular footnote follows.[^2] Then a reference with no definition, which should render as plain text rather than a note: [^~missing].

A final sidenote closes the prose.[^~b] Notes in code must not be parsed. Inline code such as `[^~a]` and `^[~nope]` stays literal, and so does a fenced block:

```md
This is an example [^~fake] and ^[~also fake] inside a code fence.

[^~fake]: Not a real definition.
```

[^1]: A regular footnote definition.
[^2]: A second regular footnote.
[^~a]: The shared sidenote, referenced twice.
[^~b]: The closing sidenote.


