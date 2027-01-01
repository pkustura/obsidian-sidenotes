import { Component, MarkdownView, Platform, TFile } from "obsidian";
import { renderNote } from "./render";
import type { MarkdownPostProcessorContext, WorkspaceLeaf } from "obsidian";
import type SidenotesPlugin from "./main";
import { markersOf, parseSidenotes, sameMarkers } from "./parse";
import type { Markers, ParsedSidenote } from "./parse";
import { layoutColumns } from "./layout";
import type { Band, ColumnsResult, Side } from "./layout";
import { buildPriority } from "./priority";
import type { Mode } from "./mode";
import { MarginColumns } from "./columns";
import { applyHostClasses, fixedSides, planSides } from "./geometry";
import { keyOfNote, sidenoteKeysForSection } from "./reading-keys";

const OBSTACLE_SELECTOR = "table, img, pre, iframe, video, .internal-embed";
const INLINE_ANCHOR = "p, li, td, th, blockquote, h1, h2, h3, h4, h5, h6";
/** Anchors the inline box goes inside (appended) rather than after. */
const INLINE_INSIDE = new Set(["LI", "TD", "TH"]);

/** Tags each sidenote footnote link's <sup> with data-sidenote-key (see reading-keys). */
function postProcess(plugin: SidenotesPlugin, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
  const links = Array.from(el.querySelectorAll<HTMLAnchorElement>("sup.footnote-ref a.footnote-link"));
  if (links.length === 0) return;
  const info = ctx.getSectionInfo(el);
  if (!info) return; // embeds, popovers: leave as ordinary footnotes
  const sectionSrc = info.text.split("\n").slice(info.lineStart, info.lineEnd + 1).join("\n");
  const keys = sidenoteKeysForSection(sectionSrc, markersOf(plugin.settings), links.map((a) => a.dataset.footref ?? ""));
  links.forEach((a, i) => {
    const key = keys[i];
    if (key === null) return;
    const sup = a.closest("sup");
    if (!sup) return;
    sup.dataset.sidenoteKey = key;
    sup.addClass("sidenote-ref");
  });
}

class ReadingController {
  private column: MarginColumns;
  private component = new Component();
  private notes: ParsedSidenote[] = [];
  private byKey = new Map<string, ParsedSidenote>();
  private hiddenDefIds = new Set<string>();
  private clicked: string | null = null;
  private expanded = new Set<string>();
  private inlineEls = new Map<string, { el: HTMLElement; content: string; component: Component }>();
  private mode: Mode = "wide";
  private frame = 0;
  private observers: { disconnect(): void }[] = [];
  private unsubscribe: () => void;
  private lastMarkers: Markers;
  private reloadSeq = 0;
  private destroyed = false;

  constructor(private plugin: SidenotesPlugin, readonly view: MarkdownView, readonly host: HTMLElement, readonly file: TFile) {
    this.component.load();
    host.addClass("sidenotes-host");
    this.column = new MarginColumns(host, plugin, file.path, this.component);
    this.column.onNoteHover = (id) => this.highlight(id);
    // Re-measure when a note's size changes (async render, shown after hidden).
    this.column.onResize = () => this.schedule();
    this.lastMarkers = markersOf(plugin.settings);

    const mo = new MutationObserver(() => this.schedule());
    const sizer = this.sizer();
    if (sizer) mo.observe(sizer, { childList: true, subtree: true });
    else mo.observe(host, { childList: true, subtree: true });
    const ro = new ResizeObserver(() => this.schedule());
    ro.observe(host);
    this.observers.push(mo, ro);

    host.addEventListener("click", this.onClick, true);
    host.addEventListener("mouseover", this.onOver);
    host.addEventListener("mouseout", this.onOut);
    this.unsubscribe = plugin.onSettingsChange(() => this.onSettings());
    void this.reload();
  }

  private sizer(): HTMLElement | null {
    return this.host.querySelector<HTMLElement>(".markdown-preview-sizer");
  }

  async reload(): Promise<void> {
    // Rapid modify events: only the latest read may apply.
    const seq = ++this.reloadSeq;
    const text = await this.plugin.app.vault.cachedRead(this.file);
    if (seq !== this.reloadSeq || this.destroyed) return;
    this.notes = parseSidenotes(text, markersOf(this.plugin.settings));
    // Footnote li ids are ordinal: after an edit or a marker change a remembered id may now
    // belong to a regular footnote. Forget them; layout re-collects ids for rendered refs.
    this.hiddenDefIds.clear();
    this.byKey = new Map();
    for (const n of this.notes) if (!this.byKey.has(keyOfNote(n))) this.byKey.set(keyOfNote(n), n);
    if (this.clicked && !this.notes.some((n) => n.id === this.clicked)) this.clicked = null;
    applyHostClasses(this.host, this.notes, this.plugin.settings.side);
    this.column.setNotes(this.notes.map((n) => ({ id: n.id, number: n.number, content: n.content, side: n.side })));
    this.schedule();
  }

  private onSettings(): void {
    const markers = markersOf(this.plugin.settings);
    if (!sameMarkers(markers, this.lastMarkers)) {
      this.lastMarkers = markers;
      this.view.previewMode.rerender(true);
      void this.reload();
      return;
    }
    this.schedule();
  }

  schedule(): void {
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      this.layout();
    });
  }

  private layout(): void {
    const sizer = this.sizer();
    if (!sizer) return;
    const s = this.plugin.settings;

    // ---- read ----
    const hostRect = this.host.getBoundingClientRect();
    const toHostY = (y: number) => y - hostRect.top + this.host.scrollTop;
    const toHostX = (x: number) => x - hostRect.left + this.host.scrollLeft;
    const sizerRect = sizer.getBoundingClientRect();
    const cs = getComputedStyle(sizer);
    const contentLeft = toHostX(sizerRect.left + parseFloat(cs.paddingLeft || "0"));
    const contentRight = toHostX(sizerRect.right - parseFloat(cs.paddingRight || "0"));
    const plan = planSides({
      contentLeft, contentRight, hostRight: this.host.clientWidth,
      noteWidth: s.noteWidth, gap: s.gap, isMobile: Platform.isMobile, setting: s.side, overflow: s.overflow, fixed: fixedSides(this.notes),
    });
    const mode = plan.mode;

    const refs = Array.from(sizer.querySelectorAll<HTMLElement>("sup.sidenote-ref[data-sidenote-key]"));
    const firstRefTop = new Map<string, number>();
    const refIds: (string | null)[] = refs.map((sup) => {
      const note = this.byKey.get(sup.dataset.sidenoteKey ?? "");
      if (!note) return null;
      if (!firstRefTop.has(note.id)) firstRefTop.set(note.id, toHostY(sup.getBoundingClientRect().top));
      return note.id;
    });
    const defTargets = refs.map((sup) => sup.querySelector<HTMLAnchorElement>("a.footnote-link")?.getAttribute("href")?.slice(1) ?? null);

    const obstacles: Record<Side, Band[]> = { left: [], right: [] };
    const blocks = Array.from(sizer.querySelectorAll<HTMLElement>(OBSTACLE_SELECTOR)).map((o) => o.getBoundingClientRect());
    for (const side of plan.sides) {
      const g = plan.geos[side]!;
      for (const r of blocks) {
        const left = toHostX(r.left), right = toHostX(r.right);
        if (r.height > 0 && right > g.left && left < g.left + g.width) obstacles[side].push({ top: toHostY(r.top), bottom: toHostY(r.bottom) });
      }
    }
    const columnHeight = toHostY(sizerRect.bottom);
    const lh = parseFloat(cs.lineHeight);
    const lineHeight = Number.isFinite(lh) ? lh : parseFloat(cs.fontSize) * 1.5;
    const heights = this.column.measureHeights();

    // ---- compute ----
    const order = this.notes.map((n) => n.id);
    let result: ColumnsResult = { placed: new Map(), collapsed: order, order };
    if (mode === "wide") {
      const layoutNotes = this.notes
        .filter((n) => firstRefTop.has(n.id))
        .map((n) => ({ id: n.id, refTop: firstRefTop.get(n.id)!, height: heights.get(n.id) ?? 0, side: n.side }));
      result = layoutColumns({
        columnHeight,
        notes: layoutNotes,
        obstacles,
        spacing: s.gap,
        maxDrift: s.maxDriftLines * lineHeight,
        priority: buildPriority(layoutNotes.map((n) => n.id), this.clicked, null),
        sides: plan.sides,
        flow: plan.flow,
        alternate: s.side === "alternate",
      });
    }
    const collapsed = new Set(result.collapsed);

    // ---- write ----
    if (this.mode === "narrow" && mode === "wide") this.expanded.clear();
    this.mode = mode;
    applyHostClasses(this.host, this.notes, this.plugin.settings.side);
    this.column.apply(mode, plan.geos, result);
    refs.forEach((sup, i) => {
      const id = refIds[i];
      const note = id ? this.notes.find((n) => n.id === id) : undefined;
      if (!note) return;
      sup.dataset.sidenoteId = note.id;
      const a = sup.querySelector("a.footnote-link");
      // Only write when changed: the MutationObserver watches childList.
      if (a && a.textContent !== String(note.number)) a.textContent = String(note.number);
      sup.toggleClass("is-collapsed", mode === "narrow" || collapsed.has(note.id) || !result.placed.has(note.id));
      const target = defTargets[i];
      if (target) this.hiddenDefIds.add(target);
    });
    this.hideDefinitions(sizer);
    this.syncInline(refs, refIds);
  }

  /** Keeps one div.sidenote-inline per expanded note next to its first rendered ref. */
  private syncInline(refs: HTMLElement[], refIds: (string | null)[]): void {
    for (const [id, entry] of this.inlineEls) {
      const note = this.notes.find((n) => n.id === id);
      if (this.expanded.has(id) && note && note.content === entry.content) continue;
      entry.el.remove();
      entry.component.unload();
      this.inlineEls.delete(id);
    }
    for (const id of this.expanded) {
      const i = refIds.indexOf(id);
      const note = this.notes.find((n) => n.id === id);
      if (i < 0 || !note) continue; // ref not rendered yet (lazy section)
      const sup = refs[i];
      const anchor = sup.closest<HTMLElement>(INLINE_ANCHOR) ?? sup.parentElement;
      if (!anchor) continue;
      let entry = this.inlineEls.get(id);
      if (!entry) {
        const el = createDiv({ cls: "sidenote-inline" });
        el.dataset.sidenoteId = id;
        el.createSpan({ cls: "sidenote-number", text: String(note.number) });
        const body = el.createDiv({ cls: "sidenote-content" });
        const component = new Component();
        component.load();
        void renderNote(this.plugin.app, note.content, body, this.file.path, component);
        entry = { el, content: note.content, component };
        this.inlineEls.set(id, entry);
      }
      // Only move when misplaced: the sizer MutationObserver would loop otherwise.
      if (INLINE_INSIDE.has(anchor.tagName)) {
        if (anchor.lastElementChild !== entry.el) anchor.appendChild(entry.el);
      } else if (anchor.nextElementSibling !== entry.el) {
        anchor.after(entry.el);
      }
    }
  }

  private hideDefinitions(sizer: HTMLElement): void {
    sizer.querySelectorAll<HTMLElement>("section.footnotes").forEach((section) => {
      const items = Array.from(section.querySelectorAll<HTMLElement>("li[id]"));
      for (const li of items) li.toggleClass("sidenote-hidden-def", this.hiddenDefIds.has(li.id));
      section.toggleClass("sidenote-hidden-def", items.length > 0 && items.every((li) => this.hiddenDefIds.has(li.id)));
    });
  }

  private idOf(target: EventTarget | null): { sup: HTMLElement; id: string } | null {
    const sup = (target as HTMLElement | null)?.closest?.<HTMLElement>("sup.sidenote-ref[data-sidenote-id]");
    return sup ? { sup, id: sup.dataset.sidenoteId! } : null;
  }

  private onClick = (e: MouseEvent) => {
    const hit = this.idOf(e.target);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    const collapsed = hit.sup.hasClass("is-collapsed");
    // Inline expansion: narrow mode, an open inline note, or a note that stayed
    // collapsed even after being clicked to the top of the priority.
    if (this.mode === "narrow" || this.expanded.has(hit.id) || (this.clicked === hit.id && collapsed)) {
      if (!this.expanded.delete(hit.id)) this.expanded.add(hit.id);
      this.schedule();
    } else if (collapsed) {
      this.clicked = hit.id;
      this.schedule();
    }
  };

  private onOver = (e: MouseEvent) => {
    const hit = this.idOf(e.target);
    if (hit) this.highlight(hit.id);
  };

  private onOut = (e: MouseEvent) => {
    if (this.idOf(e.target)) this.highlight(null);
  };

  private highlight(id: string | null): void {
    this.column.setHighlighted(id);
    this.host.querySelectorAll<HTMLElement>("sup.sidenote-ref[data-sidenote-id]").forEach((sup) => {
      sup.toggleClass("is-hovering", id !== null && sup.dataset.sidenoteId === id);
    });
  }

  destroy(): void {
    this.destroyed = true;
    if (this.frame) window.cancelAnimationFrame(this.frame);
    for (const o of this.observers) o.disconnect();
    this.host.removeEventListener("click", this.onClick, true);
    this.host.removeEventListener("mouseover", this.onOver);
    this.host.removeEventListener("mouseout", this.onOut);
    this.unsubscribe();
    for (const entry of this.inlineEls.values()) {
      entry.el.remove();
      entry.component.unload();
    }
    this.inlineEls.clear();
    this.column.destroy();
    this.component.unload();
    this.host.removeClasses(["sidenotes-host", "has-sidenotes", "sidenotes-left", "sidenotes-both"]);
    this.host.querySelectorAll(".sidenote-hidden-def").forEach((el) => el.removeClass("sidenote-hidden-def"));
  }
}

export function registerReadingView(plugin: SidenotesPlugin): void {
  plugin.registerMarkdownPostProcessor((el, ctx) => postProcess(plugin, el, ctx));

  const controllers = new Map<WorkspaceLeaf, ReadingController>();

  const sync = () => {
    const live = new Set<WorkspaceLeaf>();
    for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || view.getMode() !== "preview" || !view.file) continue;
      const host = view.previewMode.containerEl.querySelector<HTMLElement>(".markdown-preview-view") ?? view.previewMode.containerEl;
      const existing = controllers.get(leaf);
      if (existing && (existing.file !== view.file || existing.host !== host)) {
        existing.destroy();
        controllers.delete(leaf);
      }
      if (!controllers.has(leaf)) controllers.set(leaf, new ReadingController(plugin, view, host, view.file));
      live.add(leaf);
    }
    for (const [leaf, c] of controllers) {
      if (!live.has(leaf)) {
        c.destroy();
        controllers.delete(leaf);
      }
    }
  };

  plugin.app.workspace.onLayoutReady(sync);
  plugin.registerEvent(plugin.app.workspace.on("layout-change", sync));
  plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", sync));
  plugin.registerEvent(plugin.app.workspace.on("file-open", sync));
  plugin.registerEvent(
    plugin.app.vault.on("modify", (file) => {
      for (const c of controllers.values()) if (c.file === file) void c.reload();
    }),
  );
  plugin.register(() => {
    for (const c of controllers.values()) c.destroy();
    controllers.clear();
  });
}
