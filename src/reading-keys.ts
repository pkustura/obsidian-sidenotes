import { parseSidenotes, scanFootnoteRefs } from "./parse";

/**
 * Pair a section's rendered footnote links (their `data-footref` values, in DOM order)
 * with sidenotes in that section's source. Returns one stable key per link:
 * "r:<label>" for reference sidenotes, "i:<content>" for inline sidenotes, null otherwise.
 * Obsidian labels inline footnotes "[inlineN", so those are paired by order with the
 * section's inline tokens; if the counts disagree, inline links are left unkeyed.
 */
export function sidenoteKeysForSection(sectionSrc: string, marker: string, footrefs: string[]): (string | null)[] {
  const inlineTokens = scanFootnoteRefs(sectionSrc, marker).filter((t) => t.label === null);
  const inlineDomCount = footrefs.filter((f) => f.startsWith("[inline")).length;
  const inlineOk = inlineDomCount === inlineTokens.length;
  const inlineContent = new Map<number, string>();
  for (const n of parseSidenotes(sectionSrc, marker)) {
    if (n.kind === "inline") inlineContent.set(n.refs[0].from, n.content);
  }

  let inlineIndex = 0;
  return footrefs.map((f) => {
    if (f.startsWith("[inline")) {
      const token = inlineTokens[inlineIndex++];
      if (!inlineOk || !token?.isSidenote) return null;
      const content = inlineContent.get(token.from);
      return content === undefined ? null : `i:${content}`;
    }
    if (f.startsWith(marker) && f.length > marker.length) return `r:${f.slice(marker.length)}`;
    return null;
  });
}

/** The key a parsed sidenote is known by in the rendered DOM. */
export function keyOfNote(n: { kind: "ref" | "inline"; label: string | null; content: string }): string {
  return n.kind === "ref" ? `r:${n.label}` : `i:${n.content}`;
}
