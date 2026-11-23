import { useEffect } from "react";
import type { Focus, Mods } from "../domain/interaction";
import { input } from "../state/store";

export function modsOf(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): Mods {
  return { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
}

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
        key: event.key,
        code: event.code,
        mods: modsOf(event),
        focus: focusOf(event.target),
        repeat: event.repeat,
      });
      if (handled) {
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      input({ type: "keyUp", code: event.code });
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
