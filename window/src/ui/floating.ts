export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Side = "below" | "above" | "right" | "left";
export type Align = "start" | "center" | "end";

export const pointBox = (x: number, y: number): Box => ({ left: x, top: y, right: x, bottom: y });

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(value, Math.max(low, high)));

export function place(
  size: { w: number; h: number },
  anchor: Box,
  side: Side,
  align: Align,
  view: { w: number; h: number },
  gap = 6,
  margin = 8,
): { left: number; top: number; side: Side } {
  const vertical = side === "below" || side === "above";
  const room = {
    below: view.h - margin - anchor.bottom - gap,
    above: anchor.top - gap - margin,
    right: view.w - margin - anchor.right - gap,
    left: anchor.left - gap - margin,
  };
  const opposite: Record<Side, Side> = {
    below: "above",
    above: "below",
    right: "left",
    left: "right",
  };
  const needed = vertical ? size.h : size.w;
  const chosen = room[side] < needed && room[opposite[side]] > room[side] ? opposite[side] : side;

  const main = {
    below: anchor.bottom + gap,
    above: anchor.top - gap - size.h,
    right: anchor.right + gap,
    left: anchor.left - gap - size.w,
  }[chosen];
  const [from, to, length, limit] = vertical
    ? [anchor.left, anchor.right, size.w, view.w]
    : [anchor.top, anchor.bottom, size.h, view.h];
  const cross =
    align === "start" ? from : align === "end" ? to - length : (from + to) / 2 - length / 2;
  const along = clamp(cross, margin, limit - margin - length);
  const across = vertical
    ? clamp(main, margin, view.h - margin - size.h)
    : clamp(main, margin, view.w - margin - size.w);
  return vertical
    ? { left: along, top: across, side: chosen }
    : { left: across, top: along, side: chosen };
}

const NAMED = /^(Esc|Enter|Tab|Space|Backspace|Delete|Return|Home|End|Drag|Click|Scroll)$/;
const MODIFIERS = "⌃⌥⇧⌘";

export function keyCaps(shortcut: string): string[] {
  const caps: string[] = [];
  for (const part of shortcut.trim().split(/\s+/).filter(Boolean)) {
    if (NAMED.test(part)) {
      caps.push(part);
      continue;
    }
    let rest = part;
    while (rest.length > 1 && MODIFIERS.includes(rest.charAt(0))) {
      caps.push(rest.charAt(0));
      rest = rest.slice(1);
    }
    if (rest) caps.push(rest.length === 1 ? rest.toUpperCase() : rest);
  }
  return caps;
}

export function splitTip(tip: string): { label: string; keys: string | null } {
  const at = tip.search(/\s{2,}\S+$/);
  if (at < 0) return { label: tip, keys: null };
  const keys = tip.slice(at).trim();
  return keys.length <= 12 && /[⌘⌥⇧⌃↑↓←→⌫]|^[A-Z0-9?]$|^Esc$|^Enter$/.test(keys)
    ? { label: tip.slice(0, at), keys }
    : { label: tip, keys: null };
}

export function middleTruncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = max - 1;
  const head = Math.floor(keep / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}
