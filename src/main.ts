import { Plugin } from "obsidian";
import { DEFAULT_SETTINGS, SIDE_SETTINGS, SidenotesSettingTab } from "./settings";
import { registerReadingView } from "./reading";
import { sidenotesEditorExtension } from "./editor";
import type { SidenotesSettings } from "./settings";

export default class SidenotesPlugin extends Plugin {
  settings: SidenotesSettings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<() => void>();

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new SidenotesSettingTab(this.app, this));
    registerReadingView(this);
    this.registerEditorExtension(sidenotesEditorExtension(this));
    this.applyBodyClasses();
    this.onSettingsChange(() => this.applyBodyClasses());
    this.register(() => {
      document.body.removeClasses(["sidenotes-make-room", "sidenotes-left", "sidenotes-both"]);
      document.body.style.removeProperty("--sidenotes-reserve");
    });
  }

  /** "Make room" and margin side are applied by CSS from body classes (styles.css). */
  private applyBodyClasses(): void {
    const s = this.settings;
    document.body.style.setProperty("--sidenotes-reserve", `${s.noteWidth + s.gap * 2}px`);
    document.body.toggleClass("sidenotes-make-room", s.makeRoom);
    document.body.toggleClass("sidenotes-left", s.side === "left");
    // Overflow reserves the main side only; alternate reserves both.
    document.body.toggleClass("sidenotes-both", s.side === "alternate");
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) ?? {};
    // Migrate the short-lived "both-*" dropdown values.
    if (data.side === "both-overflow") Object.assign(data, { side: "right", overflow: true });
    else if (data.side === "both-alternate") data.side = "alternate";
    this.settings = { ...DEFAULT_SETTINGS, ...data };
    if (!SIDE_SETTINGS.includes(this.settings.side)) this.settings.side = DEFAULT_SETTINGS.side;
  }

  onSettingsChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    for (const cb of [...this.listeners]) cb();
  }
}
