import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { COMMANDS, type CommandId, commandRow, shownKeys } from "../domain/commands";
import { placeTip, type TipAlign, type TipSide } from "../domain/tooltip";
import type { Point } from "../domain/view";
import { Keys } from "./Keys";

const DELAY_MS = 450;
const WARM_MS = 500;
const TIPPED = "[data-tip], [data-command]";

type Tip = {
  readonly target: HTMLElement;
  readonly label: string;
  readonly keys: readonly (readonly string[])[];
};

function commandOf(element: HTMLElement): CommandId | null {
  const named = element.dataset.command;
  return COMMANDS.find((row) => row.id === named)?.id ?? null;
}

function tipOf(element: HTMLElement): Tip | null {
  const command = commandOf(element);
  const named = element.dataset.tip ?? (command === null ? null : commandRow(command).label);
  if (named === null) {
    return null;
  }
  const off = element.dataset.tipOff;
  const label = off === undefined ? named : `${named}. ${off}`;
  return { target: element, label, keys: command === null ? [] : shownKeys(command) };
}

function sideOf(element: Element): TipSide {
  return element.classList.contains("tip-up") ? "above" : "below";
}

function alignOf(element: Element): TipAlign {
  if (element.classList.contains("tip-left")) {
    return "start";
  }
  return element.classList.contains("tip-end") ? "end" : "centre";
}

function isDisabled(element: HTMLElement): boolean {
  return element instanceof HTMLButtonElement && element.disabled;
}

export function Tooltip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [at, setAt] = useState<Point | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: HTMLElement | null = null;
    let hiddenAt = Number.NEGATIVE_INFINITY;
    const hide = () => {
      clearTimeout(timer);
      if (current !== null) {
        hiddenAt = performance.now();
      }
      current = null;
      setTip(null);
    };
    const show = (element: HTMLElement, delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const shown = tipOf(element);
        if (shown === null || !element.isConnected || isDisabled(element)) {
          return;
        }
        current = element;
        setTip(shown);
      }, delay);
    };
    const onOver = (event: PointerEvent) => {
      const element =
        event.target instanceof Element ? event.target.closest<HTMLElement>(TIPPED) : null;
      if (element === current) {
        return;
      }
      if (element === null) {
        hide();
        return;
      }
      const warm = current !== null || performance.now() - hiddenAt < WARM_MS;
      hide();
      show(element, warm ? 0 : DELAY_MS);
    };
    const onFocus = (event: FocusEvent) => {
      const element = event.target;
      if (element instanceof HTMLElement && element.matches(":focus-visible")) {
        show(element, 0);
      }
    };
    window.addEventListener("pointerover", onOver, true);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    window.addEventListener("focusin", onFocus, true);
    window.addEventListener("focusout", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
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
    const shown = box.current;
    if (tip === null || shown === null) {
      setAt(null);
      return;
    }
    const anchor = tip.target.getBoundingClientRect();
    setAt(
      placeTip(
        { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height },
        { width: shown.offsetWidth, height: shown.offsetHeight },
        sideOf(tip.target),
        alignOf(tip.target),
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [tip]);

  if (tip === null) {
    return null;
  }
  return (
    <div
      ref={box}
      className="tooltip"
      role="tooltip"
      style={at === null ? { left: 0, top: 0, visibility: "hidden" } : { left: at.x, top: at.y }}
    >
      <span>{tip.label}</span>
      {tip.keys.length > 0 && <Keys chords={tip.keys} />}
    </div>
  );
}
