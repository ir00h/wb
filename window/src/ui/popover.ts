import type { RefObject } from "react";
import { useEffect, useRef } from "react";

export function useDismiss(
  isOpen: boolean,
  close: () => void,
  ...inside: (RefObject<HTMLElement | null> | { onEscape: () => boolean })[]
): void {
  const refs = inside.filter((entry): entry is RefObject<HTMLElement | null> => "current" in entry);
  const escaping = inside.find(
    (entry): entry is { onEscape: () => boolean } => "onEscape" in entry,
  );
  const latest = useRef({ refs, escape: escaping, close });
  latest.current = { refs, escape: escaping, close };
  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!latest.current.refs.some((ref) => ref.current?.contains(event.target as Node)))
        latest.current.close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopPropagation();
      event.preventDefault();
      if (latest.current.escape?.onEscape()) return;
      latest.current.close();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isOpen]);
}
