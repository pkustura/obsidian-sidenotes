import { describe, it, expect } from "vitest";
import { sidenoteKeysForSection } from "../src/reading-keys";
import type { Markers } from "../src/parse";

const M = (main: string): Markers => ({ main, left: "", right: "" });

// footrefs: the data-footref values of the section's rendered footnote links, in DOM order.
describe("sidenoteKeysForSection", () => {
  it("keys reference sidenotes by label and leaves regular footnotes alone", () => {
    expect(sidenoteKeysForSection("a[^1] b[^~x] c[^~x]", M("~"), ["1", "~x", "~x"])).toEqual([null, "r:~x", "r:~x"]);
  });

  it("pairs inline footnotes with inline tokens in order", () => {
    const src = "a^[plain] b^[~side *em*] c^[other]";
    expect(sidenoteKeysForSection(src, M("~"), ["[inline1", "[inline2", "[inline3"])).toEqual([null, "i:~side *em*", null]);
  });

  it("handles mixed reference and inline footnotes", () => {
    const src = "a[^~x] b^[~in] c[^2]";
    expect(sidenoteKeysForSection(src, M("~"), ["~x", "[inline4", "2"])).toEqual(["r:~x", "i:~in", null]);
  });

  it("gives up on inline keys when the counts do not match", () => {
    expect(sidenoteKeysForSection("a^[~in]", M("~"), ["[inline1", "[inline2"])).toEqual([null, null]);
  });

  it("ignores inline tokens inside code", () => {
    expect(sidenoteKeysForSection("`^[~no]` a^[~yes]", M("~"), ["[inline1"])).toEqual(["i:~yes"]);
  });

  it("honours a custom marker", () => {
    expect(sidenoteKeysForSection("a[^sn-x] b[^~y]", M("sn-"), ["sn-x", "~y"])).toEqual(["r:sn-x", null]);
  });

  it("does not key a bare marker label", () => {
    expect(sidenoteKeysForSection("a[^~]", M("~"), ["~"])).toEqual([null]);
  });
});
