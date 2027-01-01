import { matchMarker, parseSidenotes, scanFootnoteRefs } from "./parse";
import type { Markers, ParsedSidenote } from "./parse";

/**
 * Pair a section's rendered footnote links (their `data-footref` values, in DOM order)
 * with sidenotes in that section's source. Returns one stable key per link:
 * "r:<label>" (marker included) for reference sidenotes, "i:<marker><content>" for inline sidenotes, null otherwise.
 * Obsidian labels inline footnotes "[inlineN", so those are paired by order with the
 * section's inline tokens; if the counts disagree, inline links are left unkeyed.
 */
export function sidenoteKeysForSection(sectionSrc: string, markers: Markers, footrefs: string[]): (string | null)[] {
  const inlineTokens = scanFootnoteRefs(sectionSrc, markers).filter((t) => t.label === null);
  const inlineDomCount = footrefs.filter((f) => f.startsWith("[inline")).length;
  const inlineOk = inlineDomCount === inlineTokens.length;
  const inlineKeys = new Map<number, string>();
  for (const n of parseSidenotes(sectionSrc, markers)) {
    if (n.kind === "inline") inlineKeys.set(n.refs[0].from, keyOfNote(n));
  }

  let inlineIndex = 0;
  return footrefs.map((f) => {
    if (f.startsWith("[inline")) {
      const token = inlineTokens[inlineIndex++];
      if (!inlineOk || !token?.isSidenote) return null;
      return inlineKeys.get(token.from) ?? null;
    }
    return matchMarker(f, markers, true) ? `r:${f}` : null;
  });
}

/** The key a parsed sidenote is known by in the rendered DOM. */
export function keyOfNote(n: Pick<ParsedSidenote, "kind" | "label" | "marker" | "content">): string {
  return n.kind === "ref" ? `r:${n.label}` : `i:${n.marker}${n.content}`;
}
