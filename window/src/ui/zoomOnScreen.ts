import { useSyncExternalStore } from "react";

let percent = 100;
const listeners = new Set<() => void>();

export function zoomDrawn(zoom: number): void {
  const next = Math.round(zoom * 100);
  if (next === percent) {
    return;
  }
  percent = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePercentOnScreen(): number {
  return useSyncExternalStore(subscribe, () => percent);
}
