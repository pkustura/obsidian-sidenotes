import { PluginSettingTab, Setting } from "obsidian";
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

type NumericKey = "noteWidth" | "maxDriftLines" | "gap" | "maxNoteHeightPct";

export class SidenotesSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: SidenotesPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;

    const markerSetting = new Setting(containerEl)
      .setName("Sidenote marker")
      .setDesc("Characters after `[^` / `^[` that mark a footnote as a sidenote. Changing this makes existing sidenotes render as plain footnotes until edited.");
    const markerError = markerSetting.descEl.createDiv({ cls: "sidenotes-setting-error" });
    markerSetting.addText((t) =>
      t.setValue(s.marker).onChange(async (v) => {
        // Show the problem inline while typing; keep the last valid marker until fixed.
        if (!isValidMarker(v)) {
          markerError.setText("Not saved: use 1–8 characters, no spaces or ], not starting with a digit or a markdown symbol.");
          return;
        }
        markerError.setText("");
        s.marker = v;
        await this.plugin.saveSettings();
      }),
    );

    new Setting(containerEl)
      .setName("Create definitions automatically")
      .setDesc("After you type a new [^~label] reference and move on, add an empty [^~label]: definition in order among the others. Click the margin note to write it.")
      .addToggle((t) =>
        t.setValue(s.autoDefinitions).onChange(async (v) => {
          s.autoDefinitions = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Margin side")
      .addDropdown((d) =>
        d
          .addOption("right", "Right")
          .addOption("left", "Left")
          .addOption("alternate", "Alternate (both sides)")
          .setValue(s.side)
          .onChange(async (v) => {
            s.side = SIDE_SETTINGS.includes(v as SideSetting) ? (v as SideSetting) : "right";
            await this.plugin.saveSettings();
            this.display(); // show or hide the overflow toggle
          }),
      );

    if (s.side !== "alternate") {
      new Setting(containerEl)
        .setName("Overflow to the other side")
        .setDesc("Notes that don't fit in the main margin try the opposite margin before collapsing. (Alternate always does this.)")
        .addToggle((t) =>
          t.setValue(s.overflow).onChange(async (v) => {
            s.overflow = v;
            await this.plugin.saveSettings();
          }),
        );
    }

    this.addNumber("Note width", "Width of the sidenote column, in px.", "noteWidth", 120, 600);

    new Setting(containerEl)
      .setName("Make room for sidenotes")
      .setDesc("Narrow the text column so the margin always fits the note width.")
      .addToggle((t) =>
        t.setValue(s.makeRoom).onChange(async (v) => {
          s.makeRoom = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Prioritize note at cursor")
      .setDesc("Live Preview only. The note nearest the cursor gets layout priority.")
      .addToggle((t) =>
        t.setValue(s.prioritizeCursor).onChange(async (v) => {
          s.prioritizeCursor = v;
          await this.plugin.saveSettings();
        }),
      );

    this.addNumber("Max drift (lines)", "How far a note may be pushed from its reference before it collapses.", "maxDriftLines", 0.5, 20);
    this.addNumber("Minimum gap", "Minimum space between notes, in px.", "gap", 0, 100);
    this.addNumber("Long-note max height", "Notes taller than this are cut off and scroll (% of view height).", "maxNoteHeightPct", 10, 100);
  }

  private addNumber(name: string, desc: string, key: NumericKey, min: number, max: number): void {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(desc)
      .addText((t) =>
        t.setValue(String(this.plugin.settings[key])).onChange(async (v) => {
          const n = Number(v);
          if (v.trim() === "" || !Number.isFinite(n)) return; // keep old value
          this.plugin.settings[key] = Math.min(max, Math.max(min, n));
          await this.plugin.saveSettings();
        }),
      );
  }
}
