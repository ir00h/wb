import type { CardHeights } from "../domain/geometry";
import { ESTIMATED_CARD_HEIGHT } from "../domain/layout";

const measured = new Map<string, number>();

type Listener = (id: string, oldHeight: number | undefined) => void;
let listener: Listener = () => {};

export const heightOf: CardHeights = (id) => measured.get(id) ?? ESTIMATED_CARD_HEIGHT;

export const measuredHeight = (id: string): number | undefined => measured.get(id);

export function reportHeight(id: string, height: number): void {
  const old = measured.get(id);
  if (old !== undefined && Math.abs(old - height) < 0.5) return;
  measured.set(id, height);
  listener(id, old);
}

export function onHeightChange(handler: Listener): void {
  listener = handler;
}

export function forgetHeights(): void {
  measured.clear();
}
