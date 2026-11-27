import { MarkdownRenderer } from "obsidian";
import type { Component } from "obsidian";
import type SidenotesPlugin from "./main";
import type { LayoutResult } from "./layout";
import type { Mode } from "./mode";

export interface ColumnNote { id: string; number: number; content: string }

interface Entry {
  el: HTMLElement;
  numberEl: HTMLElement;
  contentEl: HTMLElement;
  content: string | null;
  cleanup: () => void;
}

export class MarginColumn {
  readonly el: HTMLElement;
  onNoteClick: ((id: string) => void) | null = null;
  onNoteHover: ((id: string | null) => void) | null = null;

  private entries = new Map<string, Entry>();
  private cutOff = new Set<string>();
  private unsubscribe: () => void;

  constructor(
    host: HTMLElement,
    private plugin: SidenotesPlugin,
    private sourcePath: string,
    private component: Component,
  ) {
    this.el = host.createDiv({ cls: "sidenote-column" });
    this.applySettings();
    this.unsubscribe = plugin.onSettingsChange(() => this.applySettings());
  }

  private applySettings(): void {
    const { side, noteWidth, maxNoteHeightPct } = this.plugin.settings;
    this.el.style.width = `${noteWidth}px`;
    this.el.toggleClass("is-left", side === "left");
    this.el.toggleClass("is-right", side !== "left");
    for (const { el } of this.entries.values()) el.style.maxHeight = `${maxNoteHeightPct}vh`;
  }

  setNotes(notes: ColumnNote[]): void {
    const keep = new Set(notes.map((n) => n.id));
    for (const [id, entry] of this.entries) {
      if (keep.has(id)) continue;
      entry.cleanup();
      entry.el.remove();
      this.entries.delete(id);
    }
    for (const note of notes) {
      let entry = this.entries.get(note.id);
      if (!entry) {
        entry = this.createEntry(note.id);
        this.entries.set(note.id, entry);
      }
      // Re-appending keeps DOM order equal to the given order.
      this.el.appendChild(entry.el);
      entry.numberEl.setText(String(note.number));
      if (entry.content !== note.content) {
        entry.content = note.content;
        entry.contentEl.empty();
        void MarkdownRenderer.render(this.plugin.app, note.content, entry.contentEl, this.sourcePath, this.component);
      }
    }
  }

  private createEntry(id: string): Entry {
    const el = this.el.createDiv({ cls: "sidenote" });
    el.style.maxHeight = `${this.plugin.settings.maxNoteHeightPct}vh`;
    const numberEl = el.createSpan({ cls: "sidenote-number" });
    const contentEl = el.createDiv({ cls: "sidenote-content" });
    const onClick = () => this.onNoteClick?.(id);
    const onEnter = () => this.onNoteHover?.(id);
    const onLeave = () => this.onNoteHover?.(null);
    el.addEventListener("click", onClick);
    el.addEventListener("mouseenter", onEnter);
    el.addEventListener("mouseleave", onLeave);
    const cleanup = () => {
      el.removeEventListener("click", onClick);
      el.removeEventListener("mouseenter", onEnter);
      el.removeEventListener("mouseleave", onLeave);
    };
    return { el, numberEl, contentEl, content: null, cleanup };
  }

  /** Read phase: heights, plus which notes are cut off. Writes nothing. */
  measureHeights(): Map<string, number> {
    const heights = new Map<string, number>();
    this.cutOff.clear();
    for (const [id, { el }] of this.entries) {
      heights.set(id, el.offsetHeight);
      if (el.scrollHeight > el.offsetHeight + 2) this.cutOff.add(id);
    }
    return heights;
  }

  /** Write phase: positions and classes only. */
  apply(result: LayoutResult): void {
    const collapsed = new Set(result.collapsed);
    for (const [id, { el }] of this.entries) {
      const top = result.placed.get(id);
      if (top !== undefined) el.style.top = `${top}px`;
      el.toggleClass("is-collapsed", collapsed.has(id) || top === undefined);
      el.toggleClass("is-cut-off", this.cutOff.has(id));
    }
  }

  setMode(mode: Mode): void {
    this.el.toggleClass("is-narrow", mode === "narrow");
  }

  setHighlighted(id: string | null): void {
    for (const [nid, { el }] of this.entries) el.toggleClass("is-hovering", nid === id);
  }

  destroy(): void {
    this.unsubscribe();
    for (const entry of this.entries.values()) entry.cleanup();
    this.entries.clear();
    this.el.remove();
  }
}
