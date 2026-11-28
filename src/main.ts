import { Plugin } from "obsidian";
import { DEFAULT_SETTINGS, SidenotesSettingTab } from "./settings";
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
      document.body.removeClasses(["sidenotes-make-room", "sidenotes-left"]);
      document.body.style.removeProperty("--sidenotes-reserve");
    });
  }

  /** "Make room" and margin side are applied by CSS from body classes (styles.css). */
  private applyBodyClasses(): void {
    const s = this.settings;
    document.body.style.setProperty("--sidenotes-reserve", `${s.noteWidth + s.gap * 2}px`);
    document.body.toggleClass("sidenotes-make-room", s.makeRoom);
    document.body.toggleClass("sidenotes-left", s.side === "left");
  }

  async loadSettings(): Promise<void> {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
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
