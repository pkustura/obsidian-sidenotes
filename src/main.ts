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
    // Body classes drive the "Make room" CSS; popout windows have their own body.
    this.docs.add(activeDocument);
    this.applyBodyClasses();
    this.registerEvent(
      this.app.workspace.on("window-open", (win) => {
        this.docs.add(win.doc);
        this.applyBodyClasses();
      }),
    );
    this.registerEvent(this.app.workspace.on("window-close", (win) => this.docs.delete(win.doc)));
    this.onSettingsChange(() => this.applyBodyClasses());
    this.register(() => {
      for (const doc of this.docs) {
        doc.body.removeClasses(["sidenotes-make-room", "sidenotes-left", "sidenotes-both"]);
        doc.body.style.removeProperty("--sidenotes-reserve");
      }
      this.docs.clear();
    });
  }

  private docs = new Set<Document>();

  /** "Make room" and margin side are applied by CSS from body classes (styles.css). */
  private applyBodyClasses(): void {
    const s = this.settings;
    for (const doc of this.docs) {
      doc.body.setCssProps({ "--sidenotes-reserve": `${s.noteWidth + s.gap * 2}px` });
      doc.body.toggleClass("sidenotes-make-room", s.makeRoom);
      doc.body.toggleClass("sidenotes-left", s.side === "left");
      // Overflow reserves the main side only; alternate reserves both.
      doc.body.toggleClass("sidenotes-both", s.side === "alternate");
    }
  }

  async loadSettings(): Promise<void> {
    const data = ((await this.loadData()) ?? {}) as Omit<Partial<SidenotesSettings>, "side"> & { side?: string };
    // Migrate the short-lived "both-*" dropdown values.
    if (data.side === "both-overflow") Object.assign(data, { side: "right", overflow: true });
    else if (data.side === "both-alternate") data.side = "alternate";
    this.settings = { ...DEFAULT_SETTINGS, ...data } as SidenotesSettings;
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
