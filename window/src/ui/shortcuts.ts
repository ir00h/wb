import { useEffect } from "react";
import { addPictures, picturesIn } from "../state/actions";
import { useApp } from "../state/store";
import { pasteNotes } from "../state/transfer";
import { versionsShown } from "../state/versions";
import type { Situation } from "./chords";
import { copySelected, notesIn } from "./clipboard";
import { findCommand } from "./commands";
import { modifiersOf, releaseAll, setHeld } from "./input";
import { currentOverlay } from "./overlays";
import { toWorld, viewCentre } from "./viewport";

const typing = (element: Element | null): boolean =>
  !!element &&
  (element.tagName === "TEXTAREA" ||
    element.tagName === "INPUT" ||
    element.tagName === "SELECT" ||
    (element as HTMLElement).isContentEditable);

const spaceIsFree = (element: Element | null): boolean =>
  !typing(element) && !element?.closest('button, a, [role="menu"]');

function situationOf(event: KeyboardEvent): Situation {
  const state = useApp.getState();
  const focus = document.activeElement;
  return {
    overlay: currentOverlay() !== null,
    typing: typing(focus),
    fullScreen: state.fullScreen,
    cardOpen: state.open?.type === "card",
    selected: state.selected.length,
    onButton: !!focus?.closest("button, a"),
    composing: event.isComposing,
    handled: event.defaultPrevented,
    versions: !!versionsShown(state),
  };
}

export function useShortcuts(): void {
  useEffect(() => {
    let pointer: { x: number; y: number } | null = null;
    const onPointerMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      setHeld(modifiersOf(event));
    };

    const onKeyDown = (event: KeyboardEvent) => {
      setHeld(modifiersOf(event));
      if (!useApp.getState().board) return;
      const situation = situationOf(event);
      const command = findCommand(event, situation);
      if (command) {
        if (command.run?.(event) === false) return;
        if (!command.keepDefault) event.preventDefault();
        return;
      }
      if (
        event.key === " " &&
        !event.repeat &&
        !situation.overlay &&
        spaceIsFree(document.activeElement)
      ) {
        event.preventDefault();
        setHeld({ space: true });
      }
    };

    const onKeyUp = (event: KeyboardEvent) =>
      setHeld({ ...modifiersOf(event), ...(event.key === " " ? { space: false } : {}) });
    const onBlur = releaseAll;

    const pasteAt = () => {
      const overCanvas =
        pointer && document.elementFromPoint(pointer.x, pointer.y)?.closest(".canvas");
      return pointer && overCanvas ? toWorld(pointer.x, pointer.y) : viewCentre();
    };

    const onPaste = (event: ClipboardEvent) => {
      if (typing(document.activeElement) || !useApp.getState().board || currentOverlay()) return;
      const notes = notesIn(event.clipboardData);
      if (notes) {
        event.preventDefault();
        const at = pasteAt();
        pasteNotes(notes, { x: at.x - 24, y: at.y - 16 });
        return;
      }
      const pictures = picturesIn(event.clipboardData?.files);
      if (!pictures.length) return;
      event.preventDefault();
      const at = pasteAt();
      void addPictures(pictures, at.x - 170, at.y - 40);
    };
    const onCopy = (event: ClipboardEvent) => {
      if (useApp.getState().board && !currentOverlay()) copySelected(event);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("paste", onPaste);
    window.addEventListener("copy", onCopy);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
