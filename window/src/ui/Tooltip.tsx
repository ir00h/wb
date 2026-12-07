import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Align, Side } from "./floating";
import { place, splitTip } from "./floating";
import { Keys } from "./menu";

const DELAY = 450;
const WARM = 500;

function placementOf(element: Element): { side: Side; align: Align } {
  const list = element.classList;
  const side: Side = list.contains("tip-side")
    ? "right"
    : list.contains("tip-up")
      ? "above"
      : "below";
  const align: Align =
    side === "right"
      ? "center"
      : list.contains("tip-left")
        ? "start"
        : list.contains("tip-right") || list.contains("tip-end")
          ? "end"
          : "center";
  return { side, align };
}

export function Tooltip() {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let hiddenAt = 0;
    let current: HTMLElement | null = null;
    const hide = () => {
      window.clearTimeout(timer);
      if (current) hiddenAt = performance.now();
      current = null;
      setTarget(null);
    };
    const show = (element: HTMLElement, delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const tip = element.dataset.tip;
        if (!tip || !element.isConnected || (element as HTMLButtonElement).disabled) return;
        current = element;
        setText(tip);
        setTarget(element);
      }, delay);
    };
    const onOver = (event: PointerEvent) => {
      const element =
        (event.target as Element | null)?.closest?.<HTMLElement>("[data-tip]") ?? null;
      if (element === current) return;
      if (!element) return hide();
      const warm = current !== null || performance.now() - hiddenAt < WARM;
      hide();
      show(element, warm ? 0 : DELAY);
    };
    const onFocus = (event: FocusEvent) => {
      const element = event.target as HTMLElement;
      if (element?.matches?.(":focus-visible") && element.dataset?.tip) show(element, 0);
    };
    window.addEventListener("pointerover", onOver, true);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    window.addEventListener("focusin", onFocus, true);
    window.addEventListener("focusout", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerover", onOver, true);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("wheel", hide, true);
      window.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("focusout", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  useLayoutEffect(() => {
    if (!target || !box.current) return setAt(null);
    const { side, align } = placementOf(target);
    const placed = place(
      { w: box.current.offsetWidth, h: box.current.offsetHeight },
      target.getBoundingClientRect(),
      side,
      align,
      { w: window.innerWidth, h: window.innerHeight },
      8,
    );
    setAt({ left: Math.round(placed.left), top: Math.round(placed.top) });
  }, [target]);

  if (!target) return null;
  const { label, keys } = splitTip(text);
  return createPortal(
    <div
      ref={box}
      className="tooltip"
      role="tooltip"
      style={at ? { left: at.left, top: at.top } : { left: 0, top: 0, visibility: "hidden" }}
    >
      <span>{label}</span>
      {keys && <Keys keys={keys} />}
    </div>,
    document.body,
  );
}
