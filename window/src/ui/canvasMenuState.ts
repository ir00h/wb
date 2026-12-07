import { select } from "../state/actions";
import { useApp } from "../state/store";

export type MenuTarget =
  | { type: "canvas"; at: { x: number; y: number } }
  | { type: "card"; id: string }
  | { type: "section"; id: string; colour?: boolean };

export type Shown = {
  screen: { x: number; y: number };
  target: MenuTarget;
  from: HTMLElement | null;
  keyboard: boolean;
} | null;

let shown: Shown = null;
const listeners = new Set<() => void>();
export const subscribeCanvasMenu = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function showCanvasMenu(
  screen: { x: number; y: number },
  target: MenuTarget,
  from: HTMLElement | null = null,
  keyboard = false,
): void {
  if (target.type === "card" && !useApp.getState().selected.includes(target.id))
    select([target.id]);
  shown = { screen, target, from, keyboard };
  for (const listener of listeners) listener();
}

export function hideCanvasMenu(): void {
  if (!shown) return;
  shown = null;
  for (const listener of listeners) listener();
}

export const shownCanvasMenu = (): Shown => shown;
