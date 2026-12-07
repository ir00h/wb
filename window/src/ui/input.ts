export interface Held {
  space: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

const held: Held = { space: false, meta: false, alt: false, shift: false };
const listeners = new Set<(now: Readonly<Held>) => void>();

export const heldNow = (): Readonly<Held> => held;

export function onHeld(listener: (now: Readonly<Held>) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function setHeld(patch: Partial<Held>): void {
  let changed = false;
  for (const key of Object.keys(patch) as (keyof Held)[]) {
    const value = patch[key];
    if (value === undefined || held[key] === value) continue;
    held[key] = value;
    changed = true;
  }
  if (!changed) return;
  const canvas = document.querySelector(".canvas");
  canvas?.classList.toggle("space-pan", held.space);
  canvas?.classList.toggle("mod-meta", held.meta);
  canvas?.classList.toggle("mod-alt", held.alt);
  canvas?.classList.toggle("mod-shift", held.shift);
  for (const listener of listeners) listener(held);
}

export const modifiersOf = (
  event: Pick<MouseEvent | KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): Omit<Held, "space"> => ({
  meta: event.metaKey || event.ctrlKey,
  alt: event.altKey,
  shift: event.shiftKey,
});

export const releaseAll = (): void =>
  setHeld({ space: false, meta: false, alt: false, shift: false });
