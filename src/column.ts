import { Component } from "obsidian";
import { renderNote } from "./render";
import type SidenotesPlugin from "./main";
import type { LayoutResult, Side } from "./layout";
import type { Mode } from "./mode";
import { openEditBox } from "./edit-box";
import type { EditBox, EditCallbacks } from "./edit-box";

export interface ColumnNote { id: string; number: number; content: string; side: Side | null }

export type { EditCallbacks } from "./edit-box";

interface Editing { id: string; box: EditBox; callbacks: EditCallbacks }

interface Entry {
  el: HTMLElement;
  numberEl: HTMLElement;
  contentEl: HTMLElement;
  content: string | null;
  token: number;
  child: Component | null;
  /** Last non-zero measurement; cleared when content or width may have changed. */
  lastHeight: number;
  cutOff: boolean;
  cleanup: () => void;
}

export class MarginColumn {
  readonly el: HTMLElement;
  onNoteClick: ((id: string) => void) | null = null;
  onNoteHover: ((id: string | null) => void) | null = null;
  /** Called when any note's rendered size changes (async render, shown after hidden, width change). */
  onResize: (() => void) | null = null;

  private entries = new Map<string, Entry>();
  private geometry: { left: number; width: number } | null = null;
  private editing: Editing | null = null;
  private unsubscribe: () => void;
  private resizeObserver = new ResizeObserver(() => this.onResize?.());

  /**
   * Host contract: `host` is a positioned element (the column's offset parent).
   * The column is `position: absolute` inside it; note `top` and the column
   * `left`/`width` are px in host coordinates. The adapter computes them
   * (setGeometry + layout result). `component` is owned by the caller, which
   * unloads it; `destroy()` does not unload it (it only removes the per-note
   * child components it added).
   */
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
    const { maxNoteHeightPct } = this.plugin.settings;
    for (const entry of this.entries.values()) {
      entry.el.setCssStyles({ maxHeight: `${maxNoteHeightPct}vh` });
      entry.lastHeight = 0;
    }
  }

  /** Re-renders every note if the file changed (notes resolve links relative to it). */
  setSourcePath(path: string): boolean {
    if (path === this.sourcePath) return false;
    this.sourcePath = path;
    for (const entry of this.entries.values()) entry.content = null;
    return true;
  }

  /** Stores geometry only; written by apply(). */
  setGeometry(g: { left: number; width: number }): void {
    if (this.geometry && this.geometry.width !== g.width) {
      for (const entry of this.entries.values()) entry.lastHeight = 0;
    }
    this.geometry = { left: g.left, width: g.width };
  }

  setNotes(notes: ColumnNote[]): void {
    const keep = new Set(notes.map((n) => n.id));
    if (this.editing && !keep.has(this.editing.id)) this.endEdit();
    for (const [id, entry] of this.entries) {
      if (keep.has(id)) continue;
      this.dispose(entry);
      entry.el.remove();
      this.entries.delete(id);
    }
    notes.forEach((note, i) => {
      let entry = this.entries.get(note.id);
      if (!entry) {
        entry = this.createEntry(note.id);
        this.entries.set(note.id, entry);
      }
      // Keep DOM order equal to the given order, moving only misplaced notes:
      // moving an element blurs a focused text box inside it (margin editing).
      const at = this.el.children[i] ?? null;
      if (at !== entry.el) this.el.insertBefore(entry.el, at);
      entry.numberEl.setText(String(note.number));
      // The note being edited shows its text box, not a render.
      if (this.editing?.id !== note.id && entry.content !== note.content) {
        entry.content = note.content;
        entry.lastHeight = 0;
        void this.render(entry, note.content);
      }
    });
  }

  private async render(entry: Entry, content: string): Promise<void> {
    const token = ++entry.token;
    if (entry.child) this.component.removeChild(entry.child);
    const child = this.component.addChild(new Component());
    entry.child = child;
    const tmp = createDiv();
    await renderNote(this.plugin.app, content, tmp, this.sourcePath, child);
    if (token !== entry.token) return; // superseded or destroyed; child already removed
    entry.contentEl.replaceChildren(...Array.from(tmp.childNodes));
  }

  private createEntry(id: string): Entry {
    const el = this.el.createDiv({ cls: "sidenote" });
    el.setCssStyles({ maxHeight: `${this.plugin.settings.maxNoteHeightPct}vh` });
    const numberEl = el.createSpan({ cls: "sidenote-number" });
    const contentEl = el.createDiv({ cls: "sidenote-content" });
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest("a")) return; // links still work
      this.onNoteClick?.(id);
    };
    const onEnter = () => this.onNoteHover?.(id);
    const onLeave = () => this.onNoteHover?.(null);
    el.addEventListener("click", onClick);
    el.addEventListener("mouseenter", onEnter);
    el.addEventListener("mouseleave", onLeave);
    this.resizeObserver.observe(el);
    const cleanup = () => {
      this.resizeObserver.unobserve(el);
      el.removeEventListener("click", onClick);
      el.removeEventListener("mouseenter", onEnter);
      el.removeEventListener("mouseleave", onLeave);
    };
    return { el, numberEl, contentEl, content: null, token: 0, child: null, lastHeight: 0, cutOff: false, cleanup };
  }

  private dispose(entry: Entry): void {
    entry.token++;
    if (entry.child) this.component.removeChild(entry.child);
    entry.child = null;
    entry.cleanup();
  }

  get editingId(): string | null {
    return this.editing?.id ?? null;
  }

  /** Replace a note's rendered content with a focused, auto-growing text box. */
  beginEdit(id: string, text: string, callbacks: EditCallbacks): void {
    this.endEdit();
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.token++; // drop any render in flight
    entry.el.addClass("is-editing");
    const box = openEditBox(entry.contentEl, text, callbacks, () => this.endEdit());
    this.editing = { id, box, callbacks };
  }

  /** Update the box after an outside change (e.g. undo). */
  setEditText(text: string): void {
    this.editing?.box.setText(text);
  }

  endEdit(): void {
    const ed = this.dropEdit();
    ed?.callbacks.onEnd();
  }

  /** Leave edit mode without notifying; the next setNotes renders the note again. */
  private dropEdit(): Editing | null {
    const ed = this.editing;
    if (!ed) return null;
    this.editing = null;
    ed.box.close();
    const entry = this.entries.get(ed.id);
    if (entry) {
      entry.el.removeClass("is-editing");
      entry.contentEl.empty();
      entry.content = null;
      entry.lastHeight = 0;
    }
    return ed;
  }

  /** Read phase: heights (last non-zero value when hidden), cut-off state. Writes nothing. */
  measureHeights(): Map<string, number> {
    const heights = new Map<string, number>();
    for (const [id, entry] of this.entries) {
      const h = entry.el.offsetHeight;
      if (h > 0) {
        entry.lastHeight = h;
        entry.cutOff = entry.el.scrollHeight > h + 2;
      }
      heights.set(id, entry.lastHeight);
    }
    return heights;
  }

  /** Write phase: positions and classes only. */
  apply(result: LayoutResult): void {
    if (this.geometry) {
      this.el.setCssStyles({ left: `${this.geometry.left}px`, width: `${this.geometry.width}px` });
    }
    const collapsed = new Set(result.collapsed);
    for (const [id, { el, cutOff }] of this.entries) {
      const top = result.placed.get(id);
      if (top !== undefined) el.setCssStyles({ top: `${top}px` });
      el.toggleClass("is-collapsed", collapsed.has(id) || top === undefined);
      el.toggleClass("is-cut-off", cutOff);
    }
  }

  setMode(mode: Mode): void {
    this.el.toggleClass("is-narrow", mode === "narrow");
  }

  setHighlighted(id: string | null): void {
    for (const [nid, { el }] of this.entries) el.toggleClass("is-hovering", nid === id);
  }

  destroy(): void {
    this.dropEdit();
    this.unsubscribe();
    this.resizeObserver.disconnect();
    for (const entry of this.entries.values()) this.dispose(entry);
    this.entries.clear();
    this.el.remove();
  }
}
