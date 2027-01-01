import type { Component } from "obsidian";
import type SidenotesPlugin from "./main";
import { MarginColumn } from "./column";
import type { ColumnNote, EditCallbacks } from "./column";
import { allowedSides, fixedSides } from "./geometry";
import type { ColumnsResult, Side } from "./layout";
import { resultForSide } from "./layout";
import type { Mode } from "./mode";

/**
 * One MarginColumn per margin the "Margin side" setting allows or a note
 * asks for. Columns are created and destroyed as those change; both get every note.
 */
export class MarginColumns {
  onNoteHover: ((id: string | null) => void) | null = null;
  onResize: (() => void) | null = null;
  onNoteClick: ((id: string, side: Side) => void) | null = null;

  private cols = new Map<Side, MarginColumn>();
  private notes: ColumnNote[] = [];

  constructor(
    private host: HTMLElement,
    private plugin: SidenotesPlugin,
    private sourcePath: string,
    private component: Component,
  ) {
    this.sync();
  }

  /** Match the columns to the setting. New columns get the current notes. */
  private sync(): void {
    const allowed = allowedSides(this.plugin.settings.side, this.plugin.settings.overflow, fixedSides(this.notes));
    for (const [side, col] of this.cols) {
      if (allowed.includes(side)) continue;
      col.destroy();
      this.cols.delete(side);
    }
    for (const side of allowed) {
      if (this.cols.has(side)) continue;
      const col = new MarginColumn(this.host, this.plugin, this.sourcePath, this.component);
      col.el.addClass(`is-${side}`);
      col.onNoteHover = (id) => this.onNoteHover?.(id);
      col.onResize = () => this.onResize?.();
      col.onNoteClick = (id) => this.onNoteClick?.(id, side);
      col.setNotes(this.notes);
      this.cols.set(side, col);
    }
  }

  setNotes(notes: ColumnNote[]): void {
    this.notes = notes;
    this.sync();
    for (const col of this.cols.values()) col.setNotes(notes);
  }

  /** Returns true when the path changed (notes must be set again to re-render). */
  setSourcePath(path: string): boolean {
    if (path === this.sourcePath) return false;
    this.sourcePath = path;
    for (const col of this.cols.values()) col.setSourcePath(path);
    return true;
  }

  /** Read phase. Columns have equal widths, so any rendered copy's height will do. */
  measureHeights(): Map<string, number> {
    const heights = new Map<string, number>();
    for (const col of this.cols.values()) {
      for (const [id, h] of col.measureHeights()) heights.set(id, Math.max(h, heights.get(id) ?? 0));
    }
    return heights;
  }

  /** Write phase. Sides without geometry (no room) are hidden. */
  apply(mode: Mode, geos: Partial<Record<Side, { left: number; width: number }>>, result: ColumnsResult): void {
    this.sync();
    for (const [side, col] of this.cols) {
      const geo = geos[side];
      col.setMode(mode === "wide" && geo ? "wide" : "narrow");
      if (geo) col.setGeometry(geo);
      col.apply(resultForSide(result, side));
    }
  }

  get editingId(): string | null {
    for (const col of this.cols.values()) if (col.editingId) return col.editingId;
    return null;
  }

  beginEdit(side: Side, id: string, text: string, callbacks: EditCallbacks): void {
    for (const [s, col] of this.cols) if (s !== side) col.endEdit();
    this.cols.get(side)?.beginEdit(id, text, callbacks);
  }

  setEditText(text: string): void {
    for (const col of this.cols.values()) col.setEditText(text);
  }

  endEdit(): void {
    for (const col of this.cols.values()) col.endEdit();
  }

  setHighlighted(id: string | null): void {
    for (const col of this.cols.values()) col.setHighlighted(id);
  }

  destroy(): void {
    for (const col of this.cols.values()) col.destroy();
    this.cols.clear();
  }
}
