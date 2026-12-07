import { useSyncExternalStore } from "react";
import type { View } from "../domain/types";
import { DEFAULT_VIEW } from "../domain/types";

let view: View = { ...DEFAULT_VIEW };
const listeners = new Set<(view: View) => void>();
let onChange: () => void = () => {};

export const getView = (): View => view;

export function setView(next: View): void {
  view = next;
  for (const listener of listeners) listener(view);
  onChange();
}

export function resetView(next: View): void {
  view = next;
  for (const listener of listeners) listener(view);
}

export function subscribeView(listener: (view: View) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function onViewChange(handler: () => void): void {
  onChange = handler;
}

type Item = { type: "card" | "section"; id: string };
let goToItem: (item: Item) => void = () => {};

export function onGoTo(handler: (item: Item) => void): void {
  goToItem = handler;
}

export function requestGoTo(item: Item): void {
  window.setTimeout(() => goToItem(item), 0);
}

export function useView<T>(select: (view: View) => T): T {
  return useSyncExternalStore(subscribeView, () => select(view));
}
