import { MarkdownRenderer } from "obsidian";
import type { App, Component } from "obsidian";

/** Render a note's markdown into `el`; if rendering fails, show the raw text instead of nothing. */
export async function renderNote(app: App, markdown: string, el: HTMLElement, sourcePath: string, component: Component): Promise<void> {
  try {
    await MarkdownRenderer.render(app, markdown, el, sourcePath, component);
  } catch (e) {
    console.error("Live Sidenotes: could not render a note", e);
    el.empty();
    el.setText(markdown);
  }
}
