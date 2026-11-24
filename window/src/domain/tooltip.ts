import type { Rect } from "./geometry";
import type { Point, Size } from "./view";

export type TipSide = "above" | "below";

export type TipAlign = "start" | "centre" | "end";

export const TIP_GAP = 8;

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

export function placeTip(
  anchor: Rect,
  tip: Size,
  side: TipSide,
  align: TipAlign,
  room: Size,
): Point {
  const left =
    align === "start"
      ? anchor.x
      : align === "end"
        ? anchor.x + anchor.width - tip.width
        : anchor.x + anchor.width / 2 - tip.width / 2;
  const above = anchor.y - TIP_GAP - tip.height;
  const below = anchor.y + anchor.height + TIP_GAP;
  const fitsAbove = above >= TIP_GAP;
  const fitsBelow = below + tip.height <= room.height - TIP_GAP;
  const top =
    side === "above"
      ? fitsAbove || !fitsBelow
        ? above
        : below
      : fitsBelow || !fitsAbove
        ? below
        : above;
  return {
    x: Math.round(clamp(left, TIP_GAP, room.width - tip.width - TIP_GAP)),
    y: Math.round(clamp(top, TIP_GAP, room.height - tip.height - TIP_GAP)),
  };
}
