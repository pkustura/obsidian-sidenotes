import { Component, MarkdownView, Platform, TFile } from "obsidian";
import type { MarkdownPostProcessorContext, WorkspaceLeaf } from "obsidian";
import type SidenotesPlugin from "./main";
import { parseSidenotes } from "./parse";
import type { ParsedSidenote } from "./parse";
import { layoutSidenotes } from "./layout";
import type { Band, LayoutResult } from "./layout";
import { buildPriority } from "./priority";
import { decideMode } from "./mode";
import type { Mode } from "./mode";
import { MarginColumn } from "./column";
import { columnGeometry } from "./geometry";
import { keyOfNote, sidenoteKeysForSection } from "./reading-keys";

const OBSTACLE_SELECTOR = "table, img, pre, iframe, video, .internal-embed";

/** Tags each sidenote footnote link's <sup> with data-sidenote-key (see reading-keys). */
function postProcess(plugin: SidenotesPlugin, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
  const links = Array.from(el.querySelectorAll<HTMLAnchorElement>("sup.footnote-ref a.footnote-link"));
  if (links.length === 0) return;
  const info = ctx.getSectionInfo(el);
  if (!info) return; // embeds, popovers: leave as ordinary footnotes
  const sectionSrc = info.text.split("\n").slice(info.lineStart, info.lineEnd + 1).join("\n");
  const keys = sidenoteKeysForSection(sectionSrc, plugin.settings.marker, links.map((a) => a.dataset.footref ?? ""));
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
  private column: MarginColumn;
  private component = new Component();
  private notes: ParsedSidenote[] = [];
  private byKey = new Map<string, ParsedSidenote>();
  private hiddenDefIds = new Set<string>();
  private clicked: string | null = null;
  private mode: Mode = "wide";
  private frame = 0;
  private observers: { disconnect(): void }[] = [];
  private unsubscribe: () => void;
  private lastMarker: string;

  constructor(private plugin: SidenotesPlugin, readonly view: MarkdownView, readonly host: HTMLElement, readonly file: TFile) {
    this.component.load();
    host.addClass("sidenotes-host");
    this.column = new MarginColumn(host, plugin, file.path, this.component);
    this.column.onNoteHover = (id) => this.highlight(id);
    this.column.onNoteClick = () => {};
    this.lastMarker = plugin.settings.marker;

    const mo = new MutationObserver(() => this.schedule());
    const sizer = this.sizer();
    if (sizer) mo.observe(sizer, { childList: true, subtree: true });
    else mo.observe(host, { childList: true, subtree: true });
    const ro = new ResizeObserver(() => this.schedule());
    ro.observe(host);
    // Re-measure when an async note render changes heights.
    const co = new MutationObserver(() => this.schedule());
    co.observe(this.column.el, { childList: true, subtree: true });
    this.observers.push(mo, ro, co);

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
    const text = await this.plugin.app.vault.cachedRead(this.file);
    this.notes = parseSidenotes(text, this.plugin.settings.marker);
    this.byKey = new Map();
    for (const n of this.notes) if (!this.byKey.has(keyOfNote(n))) this.byKey.set(keyOfNote(n), n);
    if (this.clicked && !this.notes.some((n) => n.id === this.clicked)) this.clicked = null;
    this.column.setNotes(this.notes.map((n) => ({ id: n.id, number: n.number, content: n.content })));
    this.schedule();
  }

  private onSettings(): void {
    if (this.plugin.settings.marker !== this.lastMarker) {
      this.lastMarker = this.plugin.settings.marker;
      this.view.previewMode.rerender(true);
      void this.reload();
      return;
    }
    this.schedule();
  }

  schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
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
    const geo = columnGeometry({ contentLeft, contentRight, hostRight: this.host.clientWidth, side: s.side, noteWidth: s.noteWidth, gap: s.gap });
    const mode = decideMode(geo.freeSpace, s.noteWidth, s.gap, Platform.isMobile);

    const refs = Array.from(sizer.querySelectorAll<HTMLElement>("sup.sidenote-ref[data-sidenote-key]"));
    const firstRefTop = new Map<string, number>();
    const refIds: (string | null)[] = refs.map((sup) => {
      const note = this.byKey.get(sup.dataset.sidenoteKey ?? "");
      if (!note) return null;
      if (!firstRefTop.has(note.id)) firstRefTop.set(note.id, toHostY(sup.getBoundingClientRect().top));
      return note.id;
    });
    const defTargets = refs.map((sup) => sup.querySelector<HTMLAnchorElement>("a.footnote-link")?.getAttribute("href")?.slice(1) ?? null);

    const colLeft = geo.left, colRight = geo.left + geo.width;
    const obstacles: Band[] = [];
    sizer.querySelectorAll<HTMLElement>(OBSTACLE_SELECTOR).forEach((o) => {
      const r = o.getBoundingClientRect();
      const left = toHostX(r.left), right = toHostX(r.right);
      if (r.height > 0 && right > colLeft && left < colRight) obstacles.push({ top: toHostY(r.top), bottom: toHostY(r.bottom) });
    });
    const columnHeight = toHostY(sizerRect.bottom);
    const lh = parseFloat(cs.lineHeight);
    const lineHeight = Number.isFinite(lh) ? lh : parseFloat(cs.fontSize) * 1.5;
    const heights = this.column.measureHeights();

    // ---- compute ----
    let result: LayoutResult = { placed: new Map(), collapsed: [] };
    if (mode === "wide") {
      const layoutNotes = this.notes
        .filter((n) => firstRefTop.has(n.id))
        .map((n) => ({ id: n.id, refTop: firstRefTop.get(n.id)!, height: heights.get(n.id) ?? 0 }));
      result = layoutSidenotes({
        columnHeight,
        notes: layoutNotes,
        obstacles,
        spacing: s.gap,
        maxDrift: s.maxDriftLines * lineHeight,
        priority: buildPriority(layoutNotes.map((n) => n.id), this.clicked, null),
      });
    }
    const collapsed = new Set(result.collapsed);

    // ---- write ----
    this.mode = mode;
    this.column.setGeometry({ left: geo.left, width: geo.width });
    this.column.setMode(mode);
    this.column.apply(result);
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
    if (this.mode === "wide" && hit.sup.hasClass("is-collapsed")) {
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
    if (this.frame) cancelAnimationFrame(this.frame);
    for (const o of this.observers) o.disconnect();
    this.host.removeEventListener("click", this.onClick, true);
    this.host.removeEventListener("mouseover", this.onOver);
    this.host.removeEventListener("mouseout", this.onOut);
    this.unsubscribe();
    this.column.destroy();
    this.component.unload();
    this.host.removeClass("sidenotes-host");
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
