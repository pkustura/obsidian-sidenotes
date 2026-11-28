import { describe, it, expect } from "vitest";
import { decideMode } from "../src/mode";

describe("decideMode", () => {
  it("is wide with plenty of room", () => expect(decideMode(300, 240, 16, false)).toBe("wide"));
  it("is narrow just under note width + gap", () => expect(decideMode(255, 240, 16, false)).toBe("narrow"));
  it("is wide at exactly note width + gap", () => expect(decideMode(256, 240, 16, false)).toBe("wide"));
  it("is always narrow on mobile", () => expect(decideMode(9999, 240, 16, true)).toBe("narrow"));
});
