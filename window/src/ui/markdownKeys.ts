import type { ClipboardEvent, KeyboardEvent } from "react";
import type { Edit } from "../domain/editing";
import { onEnter, onTab, pasteLink, wrap } from "../domain/editing";

export function applyEdit(field: HTMLTextAreaElement, edit: Edit) {
  field.setSelectionRange(edit.from, edit.to);
  const done = edit.insert
    ? document.execCommand("insertText", false, edit.insert)
    : edit.from === edit.to || document.execCommand("delete");
  if (!done) {
    field.setRangeText(edit.insert, edit.from, edit.to);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  field.setSelectionRange(...edit.select);
}

function editFor(event: KeyboardEvent<HTMLTextAreaElement>): Edit | null {
  const { value, selectionStart: start, selectionEnd: end } = event.currentTarget;
  const command = event.metaKey || event.ctrlKey;
  if (event.nativeEvent.isComposing || event.altKey) return null;
  if (event.key === "Enter" && !command && !event.shiftKey) return onEnter(value, start, end);
  if (event.key === "Tab" && !command) return onTab(value, start, end, event.shiftKey);
  if (command && !event.shiftKey && event.key.toLowerCase() === "b")
    return wrap(value, start, end, "**");
  if (command && !event.shiftKey && event.key.toLowerCase() === "i")
    return wrap(value, start, end, "*");
  return null;
}

export const markdownKeys = {
  onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const edit = editFor(event);
    if (!edit) return;
    event.preventDefault();
    applyEdit(event.currentTarget, edit);
  },
  onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const edit = pasteLink(
      value,
      selectionStart,
      selectionEnd,
      event.clipboardData.getData("text/plain"),
    );
    if (!edit) return;
    event.preventDefault();
    applyEdit(event.currentTarget, edit);
  },
};
