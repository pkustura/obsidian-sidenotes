export type Mode = "wide" | "narrow";

export function decideMode(freeSpace: number, noteWidth: number, gap: number, isMobile: boolean): Mode {
  return !isMobile && freeSpace >= noteWidth + gap ? "wide" : "narrow";
}
