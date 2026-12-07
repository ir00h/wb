import type { NoteRef } from "../domain/transfer";
import { decodeRefs, NOTES_TYPE } from "../domain/transfer";
import { useApp } from "../state/store";
import { refsOf } from "../state/transfer";
import { writePayload } from "./dragOut";

let lastCopied: { text: string; refs: NoteRef[] } | null = null;

export function textHasIt(): boolean {
  const focus = document.activeElement as HTMLElement | null;
  if (
    focus &&
    (focus.tagName === "INPUT" ||
      focus.tagName === "TEXTAREA" ||
      focus.tagName === "SELECT" ||
      focus.isContentEditable)
  )
    return true;
  const selection = window.getSelection();
  return !!selection && !selection.isCollapsed && selection.toString().trim() !== "";
}

export function copySelected(event: ClipboardEvent): boolean {
  const { selected, board } = useApp.getState();
  if (!board || !selected.length || !event.clipboardData || textHasIt()) return false;
  const refs = refsOf(selected);
  if (
    !refs.length ||
    !writePayload(
      event.clipboardData,
      refs.map((ref) => ref.id),
    )
  )
    return false;
  event.preventDefault();
  lastCopied = { text: event.clipboardData.getData("text/plain"), refs };
  return true;
}

export function notesIn(data: DataTransfer | null): NoteRef[] | null {
  if (!data) return null;
  const refs = decodeRefs(data.getData(NOTES_TYPE));
  if (refs) return refs;
  const text = data.getData("text/plain");
  return lastCopied && text && text === lastCopied.text ? lastCopied.refs : null;
}
