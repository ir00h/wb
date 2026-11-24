import { useEffect } from "react";
import { pressedOf } from "../domain/commands";
import type { Focus } from "../domain/interaction";
import { input } from "../state/store";

function focusOf(element: EventTarget | null): Focus {
  if (!(element instanceof HTMLElement)) {
    return "canvas";
  }
  if (element.isContentEditable || element.closest("input, textarea, select") !== null) {
    return "text";
  }
  return element.closest('button, a, [role="menu"]') !== null ? "control" : "canvas";
}

export function useWindowKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const handled = input({
        type: "keyDown",
        pressed: pressedOf(event),
        focus: focusOf(event.target),
        repeat: event.repeat,
      });
      if (handled) {
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      input({ type: "keyUp", pressed: pressedOf(event) });
    };
    const onBlur = () => {
      input({ type: "blur" });
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
