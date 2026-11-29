export interface EditCallbacks {
  /** Every change of the box's text. */
  onInput: (text: string) => void;
  /** Keys the caller handles (e.g. undo); return true to stop the box handling them. */
  onKey?: (e: KeyboardEvent) => boolean;
  /** Editing ended (Escape, blur, or the note went away). Not called by a silent close. */
  onEnd: () => void;
}

export interface EditBox {
  /** Update the text after an outside change (e.g. undo), keeping the caret where possible. */
  setText(text: string): void;
  /** Remove listeners; the caller replaces the box's DOM. Does not call onEnd. */
  close(): void;
}

/**
 * Cmd/Ctrl keys kept inside the edit box: text editing the textarea does itself,
 * and formatting keys that would otherwise act on the main editor behind it.
 */
const BOX_KEYS = new Set([
  "a", "c", "v", "x", "z", "y",
  "b", "i", "k", "e", "d", "l", "/", "[", "]", "enter",
  "arrowleft", "arrowright", "arrowup", "arrowdown", "backspace", "delete", "home", "end",
]);

/**
 * Fill `container` with a focused, auto-growing text box. Escape and blur call
 * `requestEnd`; the owner then closes the box and calls `callbacks.onEnd`.
 */
export function openEditBox(container: HTMLElement, text: string, callbacks: EditCallbacks, requestEnd: () => void): EditBox {
  const textarea = createEl("textarea", { cls: "sidenote-editor" });
  textarea.value = text;
  textarea.spellcheck = true;
  container.replaceChildren(textarea);
  const grow = () => {
    // Measure at natural height (CSS class), then fit the content.
    textarea.addClass("is-measuring");
    const h = textarea.scrollHeight;
    textarea.removeClass("is-measuring");
    textarea.setCssProps({ "--sidenote-editor-height": `${h}px` });
  };
  const onInput = () => {
    grow();
    callbacks.onInput(textarea.value);
  };
  const onKey = (e: KeyboardEvent) => {
    // Plain typing and the box's own editing shortcuts stay in the box. Other Cmd/Ctrl
    // shortcuts (command palette, quick switcher, …) reach Obsidian.
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || BOX_KEYS.has(e.key.toLowerCase())) e.stopPropagation();
    if (callbacks.onKey?.(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      requestEnd();
    }
  };
  // Switching to another app blurs the box too; keep editing, the browser refocuses it on return.
  const onBlur = () => {
    if (textarea.ownerDocument.hasFocus()) requestEnd();
  };
  textarea.addEventListener("input", onInput);
  textarea.addEventListener("keydown", onKey);
  textarea.addEventListener("blur", onBlur);
  grow();
  textarea.focus();
  textarea.setSelectionRange(text.length, text.length);

  return {
    setText(next: string) {
      if (textarea.value === next) return;
      const caret = Math.min(textarea.selectionStart, next.length);
      textarea.value = next;
      textarea.setSelectionRange(caret, caret);
      grow();
    },
    close() {
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("keydown", onKey);
      textarea.removeEventListener("blur", onBlur);
    },
  };
}
