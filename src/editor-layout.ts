import type { StateField } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { PluginValue, ViewUpdate } from "@codemirror/view";
import { Component, Platform, editorInfoField, editorLivePreviewField } from "obsidian";
import type SidenotesPlugin from "./main";
import { MarginColumn } from "./column";
import { columnGeometry } from "./geometry";
import { layoutSidenotes } from "./layout";
import type { Band, LayoutResult } from "./layout";
import { decideMode } from "./mode";
import type { Mode } from "./mode";
import { buildPriority, nearestNoteId } from "./priority";
import { refreshNotes, setClicked, setCollapsed, setMode, toggleExpanded } from "./editor";
import type { SidenoteEditorState } from "./editor";

const OBSTACLE_SELECTOR = "table, img, pre, iframe, video, .internal-embed, .cm-embed-block";
const CURSOR_DEBOUNCE_MS = 300;

interface Measured {
  geo: { left: number; width: number };
  mode: Mode;
  result: LayoutResult;
}

/** Live Preview margin layer: one MarginColumn per editor, laid out in CodeMirror's measure cycle. */
export function sidenoteLayoutPlugin(plugin: SidenotesPlugin, field: StateField<SidenoteEditorState>) {
  return ViewPlugin.fromClass(
    class implements PluginValue {
      column: MarginColumn | null = null;
      component = new Component();
      cursorNearest: string | null = null;
      cursorTimer = 0;
      observer: MutationObserver | null = null;
      unsubscribe: () => void;
      marker = plugin.settings.marker;
      lastNotes: unknown = null;

      constructor(readonly view: EditorView) {
        this.component.load();
        const file = view.state.field(editorInfoField, false)?.file;
        if (file) {
          view.scrollDOM.addClass("sidenotes-host");
          this.column = new MarginColumn(view.scrollDOM, plugin, file.path, this.component);
          this.column.onNoteHover = (id) => this.highlight(id);
          this.column.onResize = () => this.schedule();
          // Re-measure when an async note render changes heights.
          this.observer = new MutationObserver(() => this.schedule());
          this.observer.observe(this.column.el, { childList: true, subtree: true });
          this.syncNotes();
        }
        this.unsubscribe = plugin.onSettingsChange(() => this.onSettings());
        this.schedule();
      }

      onSettings(): void {
        if (plugin.settings.marker !== this.marker) {
          this.marker = plugin.settings.marker;
          this.view.dispatch({ effects: refreshNotes.of(null) });
        }
        this.schedule();
      }

      syncNotes(): void {
        const { notes } = this.view.state.field(field);
        // "Make room" (styles.css) only reserves space where sidenotes render. Set before
        // paint so the text doesn't flash at full width when switching notes.
        const lp = !!this.view.state.field(editorLivePreviewField, false);
        this.view.dom.toggleClass("has-sidenotes", !!this.column && lp && notes.length > 0);
        if (notes === this.lastNotes || !this.column) return;
        this.lastNotes = notes;
        this.column.setNotes(notes.map((n) => ({ id: n.id, number: n.number, content: n.content })));
      }

      update(u: ViewUpdate): void {
        // Obsidian reuses the editor across files; follow the file for link resolution.
        const file = u.state.field(editorInfoField, false)?.file;
        if (file && this.column?.setSourcePath(file.path)) this.lastNotes = null;
        this.syncNotes();
        const fieldChanged = u.startState.field(field).clicked !== u.state.field(field).clicked;
        const lpChanged = u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false);
        if (u.docChanged || u.viewportChanged || u.geometryChanged || fieldChanged || lpChanged) this.schedule();
        if (u.selectionSet && plugin.settings.prioritizeCursor) {
          window.clearTimeout(this.cursorTimer);
          this.cursorTimer = window.setTimeout(() => this.updateCursorNearest(), CURSOR_DEBOUNCE_MS);
        }
      }

      updateCursorNearest(): void {
        const state = this.view.state;
        const head = state.selection.main.head;
        const cur = state.doc.lineAt(head).number;
        const window_ = {
          from: state.doc.line(Math.max(1, cur - 3)).from,
          to: state.doc.line(Math.min(state.doc.lines, cur + 3)).to,
        };
        const nearest = nearestNoteId(state.field(field).notes, head, window_);
        if (nearest !== this.cursorNearest) {
          this.cursorNearest = nearest;
          this.schedule();
        }
      }

      schedule(): void {
        if (!this.column) return;
        this.view.requestMeasure<Measured | null>({ key: this, read: () => this.read(), write: (m) => this.write(m) });
      }

      read(): Measured | null {
        const view = this.view;
        const column = this.column!;
        const s = plugin.settings;
        if (!view.state.field(editorLivePreviewField, false)) return null;
        const { notes, clicked } = view.state.field(field);

        const scrollRect = view.scrollDOM.getBoundingClientRect();
        const toHostY = (y: number) => y - scrollRect.top + view.scrollDOM.scrollTop;
        const toHostX = (x: number) => x - scrollRect.left + view.scrollDOM.scrollLeft;
        const contentRect = view.contentDOM.getBoundingClientRect();
        const cs = getComputedStyle(view.contentDOM);
        const geo = columnGeometry({
          contentLeft: toHostX(contentRect.left + parseFloat(cs.paddingLeft || "0")),
          contentRight: toHostX(contentRect.right - parseFloat(cs.paddingRight || "0")),
          hostRight: view.scrollDOM.clientWidth,
          side: s.side,
          noteWidth: s.noteWidth,
          gap: s.gap,
        });
        const mode = decideMode(geo.freeSpace, s.noteWidth, s.gap, Platform.isMobile);
        const heights = column.measureHeights();
        if (mode === "narrow") return { geo, mode, result: { placed: new Map(), collapsed: notes.map((n) => n.id) } };

        const { from: vFrom, to: vTo } = view.viewport;
        const layoutNotes = notes.map((n) => {
          const pos = n.refs[0].from;
          let top: number;
          const coords = pos >= vFrom && pos <= vTo ? view.coordsAtPos(pos) : null;
          if (coords) top = toHostY(coords.top);
          else top = toHostY(view.documentTop + view.lineBlockAt(pos).top);
          return { id: n.id, refTop: top, height: heights.get(n.id) ?? 0 };
        });

        const colLeft = geo.left, colRight = geo.left + geo.width;
        const obstacles: Band[] = [];
        view.contentDOM.querySelectorAll<HTMLElement>(OBSTACLE_SELECTOR).forEach((o) => {
          const r = o.getBoundingClientRect();
          const left = toHostX(r.left), right = toHostX(r.right);
          if (r.height > 0 && right > colLeft && left < colRight) obstacles.push({ top: toHostY(r.top), bottom: toHostY(r.bottom) });
        });

        const result = layoutSidenotes({
          columnHeight: toHostY(view.documentTop + view.contentHeight),
          notes: layoutNotes,
          obstacles,
          spacing: s.gap,
          maxDrift: s.maxDriftLines * view.defaultLineHeight,
          priority: buildPriority(notes.map((n) => n.id), clicked, s.prioritizeCursor ? this.cursorNearest : null),
        });
        return { geo, mode, result };
      }

      write(m: Measured | null): void {
        const column = this.column!;
        if (!m) {
          column.setMode("narrow");
          return;
        }
        column.setGeometry(m.geo);
        column.setMode(m.mode);
        column.apply(m.result);

        const st = this.view.state.field(field);
        const sameCollapsed = st.collapsed.size === m.result.collapsed.length && m.result.collapsed.every((id) => st.collapsed.has(id));
        if (!sameCollapsed || st.mode !== m.mode) {
          // Never dispatch inside the measure cycle.
          queueMicrotask(() => {
            this.view.dispatch({ effects: [setCollapsed.of(m.result.collapsed), setMode.of(m.mode)] });
          });
        }
      }

      highlight(id: string | null): void {
        this.column?.setHighlighted(id);
        this.view.contentDOM.querySelectorAll<HTMLElement>("sup.sidenote-ref[data-sidenote-id]").forEach((sup) => {
          sup.toggleClass("is-hovering", id !== null && sup.dataset.sidenoteId === id);
        });
      }

      destroy(): void {
        window.clearTimeout(this.cursorTimer);
        this.observer?.disconnect();
        this.unsubscribe();
        this.column?.destroy();
        this.component.unload();
        this.view.scrollDOM.removeClass("sidenotes-host");
        this.view.dom.removeClass("has-sidenotes");
      }
    },
    {
      eventHandlers: {
        mousedown(e: MouseEvent) {
          const sup = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("sup.sidenote-ref[data-sidenote-id]");
          if (!sup) return false;
          const id = sup.dataset.sidenoteId!;
          const st = this.view.state.field(field);
          // Inline expansion: narrow mode, an open inline note, or a note that stayed
          // collapsed even after being clicked to the top of the priority.
          if (st.mode === "narrow" || st.expanded.has(id) || (st.clicked === id && st.collapsed.has(id))) {
            e.preventDefault();
            this.view.dispatch({ effects: toggleExpanded.of(id) });
            return true;
          }
          if (!sup.hasClass("is-collapsed")) return false;
          e.preventDefault();
          this.view.dispatch({ effects: setClicked.of(id) });
          return true;
        },
        mouseover(e: MouseEvent) {
          const sup = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("sup.sidenote-ref[data-sidenote-id]");
          if (sup) this.highlight(sup.dataset.sidenoteId!);
        },
        mouseout(e: MouseEvent) {
          const sup = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("sup.sidenote-ref[data-sidenote-id]");
          if (sup) this.highlight(null);
        },
      },
    },
  );
}
