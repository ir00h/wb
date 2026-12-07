import { useSyncExternalStore } from "react";

export type PalettePage = "tags" | "move" | "new-board" | "stack";

export type Overlay = { kind: "palette"; page: PalettePage | null } | { kind: "shortcuts" } | null;

let shown: Overlay = null;
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();
const openListeners = new Set<() => void>();

const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function onOverlayOpen(listener: () => void): () => void {
  openListeners.add(listener);
  return () => void openListeners.delete(listener);
}

function show(next: Overlay, from?: Element | null): void {
  if (!shown) {
    const active = from ?? document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  shown = next;
  for (const listener of openListeners) listener();
  changed();
}

export const openPalette = (page: PalettePage | null = null, from?: Element | null): void =>
  show({ kind: "palette", page }, from);

export const openShortcuts = (from?: Element | null): void => show({ kind: "shortcuts" }, from);

export function closeOverlay(): void {
  if (!shown) return;
  shown = null;
  changed();
  const back = opener;
  opener = null;
  if (back?.isConnected) back.focus({ preventScroll: true });
}

export const currentOverlay = (): Overlay => shown;

export function useOverlay(): Overlay {
  return useSyncExternalStore(subscribe, () => shown);
}
