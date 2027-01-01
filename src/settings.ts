import { PluginSettingTab } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type { App } from "obsidian";
import { DEFAULT_LEFT_MARKER, DEFAULT_MARKER, DEFAULT_RIGHT_MARKER, isValidMarker } from "./parse";
import type SidenotesPlugin from "./main";
import type { SideSetting } from "./geometry";

export interface SidenotesSettings {
  marker: string;
  sideMarkers: boolean;
  leftMarker: string;
  rightMarker: string;
  autoDefinitions: boolean;
  side: SideSetting;
  overflow: boolean;
  noteWidth: number;
  makeRoom: boolean;
  prioritizeCursor: boolean;
  maxDriftLines: number;
  gap: number;
  maxNoteHeightPct: number;
}

export const DEFAULT_SETTINGS: SidenotesSettings = {
  marker: DEFAULT_MARKER,
  sideMarkers: false,
  leftMarker: DEFAULT_LEFT_MARKER,
  rightMarker: DEFAULT_RIGHT_MARKER,
  autoDefinitions: true,
  side: "right",
  overflow: false,
  noteWidth: 240,
  makeRoom: false,
  prioritizeCursor: true,
  maxDriftLines: 10,
  gap: 16,
  maxNoteHeightPct: 50,
};

export const SIDE_SETTINGS: SideSetting[] = ["right", "left", "alternate"];

const MARKER_ERROR = "Use 1–8 characters, no spaces or ], not starting with a digit or a markdown symbol.";

type Key = keyof SidenotesSettings;

/** Numeric settings and their allowed ranges (values are clamped on save). */
const RANGES: Partial<Record<Key, [number, number]>> = {
  noteWidth: [120, 600],
  maxDriftLines: [0.5, 20],
  gap: [0, 100],
  maxNoteHeightPct: [10, 100],
};

const rangeError = (key: Key) => (v: number): string | void => {
  const [min, max] = RANGES[key]!;
  if (!Number.isFinite(v) || v < min || v > max) return `Use a number from ${min} to ${max}.`;
};

export class SidenotesSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: SidenotesPlugin) {
    super(app, plugin);
  }

  /** Markers must be valid and differ from each other; only side markers may be empty (off). */
  private markerError(key: "marker" | "leftMarker" | "rightMarker", v: string): string | undefined {
    if (v === "" && key !== "marker") return undefined;
    if (!isValidMarker(v)) return MARKER_ERROR;
    if (!this.plugin.settings.sideMarkers) return undefined;
    const others = (["marker", "leftMarker", "rightMarker"] as const).filter((k) => k !== key);
    return others.some((k) => this.plugin.settings[k] === v) ? "Already used by another marker." : undefined;
  }

  /** Declarative settings (Obsidian 1.13+): rendered by Obsidian and included in settings search. */
  getSettingDefinitions(): SettingDefinitionItem<Key>[] {
    const d = DEFAULT_SETTINGS;
    return [
      {
        name: "Sidenote marker",
        desc: "Characters after [^ or ^[ that mark a footnote as a sidenote. Changing this makes existing sidenotes render as plain footnotes until edited.",
        control: { type: "text", key: "marker", defaultValue: d.marker, validate: (v) => this.markerError("marker", v) },
      },
      {
        name: "Left and right markers",
        desc: "Choose the margin note by note with two more markers. Footnotes that already start with one of them become sidenotes; a backslash, as in ^[\\{text], keeps an inline footnote plain.",
        control: { type: "toggle", key: "sideMarkers", defaultValue: d.sideMarkers },
      },
      {
        name: "Left margin marker",
        visible: () => this.plugin.settings.sideMarkers,
        desc: "Use this marker instead to put a note in the left margin, whatever the margin side below. Leave empty to turn off.",
        control: { type: "text", key: "leftMarker", defaultValue: d.leftMarker, validate: (v) => this.markerError("leftMarker", v) },
      },
      {
        name: "Right margin marker",
        visible: () => this.plugin.settings.sideMarkers,
        desc: "Use this marker instead to put a note in the right margin, whatever the margin side below. Leave empty to turn off.",
        control: { type: "text", key: "rightMarker", defaultValue: d.rightMarker, validate: (v) => this.markerError("rightMarker", v) },
      },
      {
        name: "Create definitions automatically",
        desc: "After you type a new [^~label] reference and move on, add an empty [^~label]: definition in order among the others. Click the margin note to write it.",
        control: { type: "toggle", key: "autoDefinitions", defaultValue: d.autoDefinitions },
      },
      {
        name: "Margin side",
        desc: "Which margin holds notes that don't use a left or right marker. Alternate uses both, switching sides in order.",
        control: { type: "dropdown", key: "side", defaultValue: d.side, options: { right: "Right", left: "Left", alternate: "Alternate (both sides)" } },
      },
      {
        name: "Overflow to the other side",
        desc: "Notes that don't fit in the main margin try the opposite margin before collapsing.",
        visible: () => this.plugin.settings.side !== "alternate",
        control: { type: "toggle", key: "overflow", defaultValue: d.overflow },
      },
      {
        name: "Note width",
        desc: "Width of the sidenote column, in px.",
        control: { type: "number", key: "noteWidth", defaultValue: d.noteWidth, min: 120, max: 600, validate: rangeError("noteWidth") },
      },
      {
        name: "Make room for sidenotes",
        desc: "In notes with sidenotes, reserve the margin, moving the text as little as possible.",
        control: { type: "toggle", key: "makeRoom", defaultValue: d.makeRoom },
      },
      {
        name: "Prioritize note at cursor",
        desc: "Live Preview only. The note nearest the cursor gets layout priority.",
        control: { type: "toggle", key: "prioritizeCursor", defaultValue: d.prioritizeCursor },
      },
      {
        name: "Max drift (lines)",
        desc: "How far a note may be pushed from its reference before it collapses.",
        control: { type: "number", key: "maxDriftLines", defaultValue: d.maxDriftLines, min: 0.5, max: 20, step: 0.5, validate: rangeError("maxDriftLines") },
      },
      {
        name: "Minimum gap",
        desc: "Minimum space between notes, in px.",
        control: { type: "number", key: "gap", defaultValue: d.gap, min: 0, max: 100, validate: rangeError("gap") },
      },
      {
        name: "Long-note max height",
        desc: "Notes taller than this are cut off and scroll (% of view height).",
        control: { type: "number", key: "maxNoteHeightPct", defaultValue: d.maxNoteHeightPct, min: 10, max: 100, validate: rangeError("maxNoteHeightPct") },
      },
    ];
  }

  getControlValue(key: string): unknown {
    return this.plugin.settings[key as Key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const k = key as Key;
    const range = RANGES[k];
    const v = range && typeof value === "number" ? Math.min(range[1], Math.max(range[0], value)) : value;
    (this.plugin.settings as unknown as Record<string, unknown>)[k] = v;
    await this.plugin.saveSettings();
    if (k === "side" || k === "sideMarkers") this.refreshDomState(); // show or hide dependent settings
  }
}
