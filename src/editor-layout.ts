import type { StateField } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { PluginValue, ViewUpdate } from "@codemirror/view";
import { Component, Platform, editorInfoField, editorLivePreviewField } from "obsidian";
import type SidenotesPlugin from "./main";
import { MarginColumns } from "./columns";
import { applyHostClasses, fixedSides, planSides } from "./geometry";
import { markersOf, sameMarkers } from "./parse";
import { layoutColumns } from "./layout";
import type { Band, ColumnsResult, Side } from "./layout";
import type { Mode } from "./mode";
import { buildPriority, nearestNoteId } from "./priority";
import { startNoteEdit } from "./editor-edit";
import type { NoteEditSession } from "./editor-edit";
import { refreshNotes, setClicked, setCollapsed, setMode, toggleExpanded } from "./editor";
import type { SidenoteEditorState } from "./editor";

const OBSTACLE_SELECTOR = "table, img, pre, iframe, video, .internal-embed, .cm-embed-block";
const CURSOR_DEBOUNCE_MS = 300;

interface Measured {
  geos: Partial<Record<Side, { left: number; width: number }>>;
  mode: Mode;
  result: ColumnsResult;
}

/** Live Preview margin layer: one MarginColumns per editor, laid out in CodeMirror's measure cycle. */
export function sidenoteLayoutPlugin(plugin: SidenotesPlugin, field: StateField<SidenoteEditorState>) {
  return ViewPlugin.fromClass(
    class implements PluginValue {
      column: MarginColumns | null = null;
      component = new Component();
      cursorNearest: string | null = null;
      cursorTimer = 0;
      unsubscribe: () => void;
      markers = markersOf(plugin.settings);
      lastNotes: unknown = null;
      /** Last layout written, to pin a note where it is when editing starts. */
      lastResult: ColumnsResult | null = null;
      session: NoteEditSession | null = null;
      pin: { id: string; side: Side; top: number } | null = null;

      constructor(readonly view: EditorView) {
        this.component.load();
        this.ensureColumn();
        this.unsubscribe = plugin.onSettingsChange(() => this.onSettings());
        this.schedule();
      }

      /** Create the margin once the editor knows its file (it may not at construction). */
      ensureColumn(): void {
        if (this.column) return;
        const file = this.view.state.field(editorInfoField, false)?.file;
        if (!file) return;
        this.view.scrollDOM.addClass("sidenotes-host");
        this.column = new MarginColumns(this.view.scrollDOM, plugin, file.path, this.component);
        this.column.onNoteHover = (id) => this.highlight(id);
        // Re-measure when a note's size changes (async render, shown after hidden).
        this.column.onResize = () => this.schedule();
        this.column.onNoteClick = (id, side) => this.beginEdit(id, side);
        this.syncNotes();
        this.schedule();
      }

      onSettings(): void {
        const markers = markersOf(plugin.settings);
        if (!sameMarkers(markers, this.markers)) {
          this.markers = markers;
          this.view.dispatch({ effects: refreshNotes.of(null) });
        }
        this.syncNotes();
        this.schedule();
      }

      syncNotes(): void {
        const { notes } = this.view.state.field(field);
        // "Make room" (styles.css) only reserves space where sidenotes render. Set before
        // paint so the text doesn't flash at full width when switching notes.
        const lp = !!this.view.state.field(editorLivePreviewField, false);
        applyHostClasses(this.view.dom, this.column && lp ? notes : [], plugin.settings.side);
        if (notes === this.lastNotes || !this.column) return;
        this.lastNotes = notes;
        this.column.setNotes(notes.map((n) => ({ id: n.id, number: n.number, content: n.content, side: n.side })));
      }

      update(u: ViewUpdate): void {
        if (u.docChanged && this.session && this.column?.editingId) {
          const note = this.session.resolve();
          // Gone, or renumbered so the column's entry now shows another note: stop editing.
          if (!note || note.id !== this.column.editingId) queueMicrotask(() => this.column?.endEdit());
        }
        this.ensureColumn();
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

      /** Click on a margin note: edit its text in place, writing each change to the source. */
      beginEdit(id: string, side: Side): void {
        const column = this.column;
        if (!column || column.editingId === id) return;
        if (!this.view.state.field(editorLivePreviewField, false)) return;
        const note = this.view.state.field(field).notes.find((n) => n.id === id);
        if (!note) return;
        const placed = this.lastResult?.placed.get(id);
        const session = startNoteEdit(
          this.view, plugin, field, note,
          (t) => column.setEditText(t),
          () => column.endEdit(),
          () => {
            this.session = null;
            this.pin = null;
            // Leave the blur/keydown handler before re-rendering.
            queueMicrotask(() => {
              this.lastNotes = null;
              this.syncNotes();
              this.schedule();
            });
          },
        );
        this.session = session;
        // Hold the note where it is (side and top) while it's edited.
        this.pin = placed && placed.side === side ? { id, side, top: placed.top } : null;
        column.beginEdit(side, id, session.text, session.callbacks);
        this.schedule();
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
        const plan = planSides({
          contentLeft: toHostX(contentRect.left + parseFloat(cs.paddingLeft || "0")),
          contentRight: toHostX(contentRect.right - parseFloat(cs.paddingRight || "0")),
          hostRight: view.scrollDOM.clientWidth,
          noteWidth: s.noteWidth,
          gap: s.gap,
          isMobile: Platform.isMobile,
          setting: s.side, overflow: s.overflow, fixed: fixedSides(notes),
        });
        const heights = column.measureHeights();
        const order = notes.map((n) => n.id);
        if (plan.mode === "narrow") return { geos: {}, mode: "narrow", result: { placed: new Map(), collapsed: order, order } };

        const { from: vFrom, to: vTo } = view.viewport;
        const layoutNotes = notes.map((n) => {
          const pos = n.refs[0].from;
          let top: number;
          const coords = pos >= vFrom && pos <= vTo ? view.coordsAtPos(pos) : null;
          if (coords) top = toHostY(coords.top);
          else top = toHostY(view.documentTop + view.lineBlockAt(pos).top);
          return { id: n.id, refTop: top, height: heights.get(n.id) ?? 0, side: n.side };
        });

        const obstacles: Record<Side, Band[]> = { left: [], right: [] };
        const blocks = Array.from(view.contentDOM.querySelectorAll<HTMLElement>(OBSTACLE_SELECTOR)).map((o) => o.getBoundingClientRect());
        for (const side of plan.sides) {
          const g = plan.geos[side]!;
          for (const r of blocks) {
            const left = toHostX(r.left), right = toHostX(r.right);
            if (r.height > 0 && right > g.left && left < g.left + g.width) obstacles[side].push({ top: toHostY(r.top), bottom: toHostY(r.bottom) });
          }
        }

        const result = layoutColumns({
          columnHeight: toHostY(view.documentTop + view.contentHeight),
          notes: layoutNotes,
          obstacles,
          spacing: s.gap,
          maxDrift: s.maxDriftLines * view.defaultLineHeight,
          priority: buildPriority(order, clicked, s.prioritizeCursor ? this.cursorNearest : null),
          // The note being edited stays where it was (side and top).
          pinned: this.pin && column.editingId === this.pin.id ? this.pin : null,
          sides: plan.sides,
          flow: plan.flow,
          alternate: s.side === "alternate",
        });
        return { geos: plan.geos, mode: plan.mode, result };
      }

      write(m: Measured | null): void {
        const column = this.column!;
        if (!m) {
          column.apply("narrow", {}, { placed: new Map(), collapsed: [], order: [] });
          return;
        }
        column.apply(m.mode, m.geos, m.result);
        this.lastResult = m.result;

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
        this.unsubscribe();
        this.column?.destroy();
        this.component.unload();
        this.view.scrollDOM.removeClass("sidenotes-host");
        applyHostClasses(this.view.dom, [], plugin.settings.side);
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
