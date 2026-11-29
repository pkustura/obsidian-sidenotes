import { PluginSettingTab, Setting } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import type { App } from "obsidian";
import { DEFAULT_MARKER, isValidMarker } from "./parse";
import type SidenotesPlugin from "./main";
import type { SideSetting } from "./geometry";

export interface SidenotesSettings {
  marker: string;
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

  /** Declarative settings (Obsidian 1.13+): rendered by Obsidian and included in settings search. */
  getSettingDefinitions(): SettingDefinitionItem<Key>[] {
    const d = DEFAULT_SETTINGS;
    return [
      {
        name: "Sidenote marker",
        desc: "Characters after [^ or ^[ that mark a footnote as a sidenote. Changing this makes existing sidenotes render as plain footnotes until edited.",
        control: { type: "text", key: "marker", defaultValue: d.marker, validate: (v) => (isValidMarker(v) ? undefined : MARKER_ERROR) },
      },
      {
        name: "Create definitions automatically",
        desc: "After you type a new [^~label] reference and move on, add an empty [^~label]: definition in order among the others. Click the margin note to write it.",
        control: { type: "toggle", key: "autoDefinitions", defaultValue: d.autoDefinitions },
      },
      {
        name: "Margin side",
        desc: "Which margin holds the notes. Alternate uses both, switching sides in order.",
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
    if (k === "side") this.refreshDomState?.(); // show or hide the overflow toggle
  }

  /** Fallback for Obsidian before 1.13: render the same definitions imperatively. */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const item of this.getSettingDefinitions()) {
      if (!("control" in item) || !item.control) continue;
      const def = item;
      if (typeof def.visible === "function" ? !def.visible() : def.visible === false) continue;
      const setting = new Setting(containerEl).setName(def.name);
      if (typeof def.desc === "string") setting.setDesc(def.desc);
      const error = setting.descEl.createDiv({ cls: "sidenotes-setting-error" });
      const c = def.control;
      const save = async (v: unknown, validate?: (v: never) => string | void | Promise<string | void>) => {
        const msg = validate ? await validate(v as never) : undefined;
        error.setText(msg || "");
        if (msg) return; // keep the last valid value
        await this.setControlValue(c.key, v);
        if (c.key === "side") this.display();
      };
      const current = this.getControlValue(c.key);
      if (c.type === "toggle") setting.addToggle((t) => t.setValue(current as boolean).onChange((v) => save(v)));
      else if (c.type === "dropdown") setting.addDropdown((dd) => dd.addOptions(c.options).setValue(current as string).onChange((v) => save(v)));
      else if (c.type === "text") setting.addText((t) => t.setValue(current as string).onChange((v) => save(v, c.validate)));
      else if (c.type === "number")
        setting.addText((t) =>
          t.setValue(String(current)).onChange((v) => (v.trim() === "" ? undefined : save(Number(v), c.validate))),
        );
    }
  }
}
