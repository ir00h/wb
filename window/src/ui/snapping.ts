import { useSyncExternalStore } from "react";
import type { Rect } from "../domain/geometry";
import { boundsOf, cardRect, cardWidth, intersects, liveCards } from "../domain/geometry";
import type { Guide } from "../domain/snap";
import { snapMove, snapResize } from "../domain/snap";
import { heightOf } from "../state/heights";
import { currentBoard } from "../state/store";
import { getView } from "../state/view";
import { canvasBox, toWorld } from "./viewport";

type Point = { x: number; y: number };

const SNAP_DISTANCE = 6;

let guides: Guide[] = [];
const listeners = new Set<() => void>();

export function showGuides(next: Guide[]): void {
  if (!next.length && !guides.length) return;
  if (JSON.stringify(next) === JSON.stringify(guides)) return;
  guides = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useGuides(): Guide[] {
  return useSyncExternalStore(subscribe, () => guides);
}

interface Moving {
  cards: Iterable<string>;
  sections?: Iterable<string>;
}

function targets(moving: Moving): Rect[] {
  const board = currentBoard();
  const box = canvasBox();
  const [from, to] = [toWorld(box.left, box.top), toWorld(box.right, box.bottom)];
  const sight = { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y };
  const [cards, sections] = [new Set(moving.cards), new Set(moving.sections ?? [])];
  return [
    ...liveCards(board)
      .filter(([id]) => !cards.has(id))
      .map(([id, card]) => cardRect(card, heightOf(id))),
    ...Object.entries(board.sections)
      .filter(([id]) => !sections.has(id))
      .map(([, section]): Rect => ({ x: section.x, y: section.y, w: section.w, h: section.h })),
  ].filter((rect) => intersects(rect, sight));
}

const distance = (): number => SNAP_DISTANCE / getView().zoom;

export function snapDrag(
  on: boolean,
  cards: Record<string, Point>,
  sections: Record<string, Point>,
  lead: string | null,
  dx: number,
  dy: number,
): Point {
  const board = currentBoard();
  const leading = lead ? board.sections[lead] : undefined;
  const leadAt = lead ? sections[lead] : undefined;
  const dragged: Rect | null =
    leading && leadAt
      ? { x: leadAt.x + dx, y: leadAt.y + dy, w: leading.w, h: leading.h }
      : boundsOf(
          Object.entries(cards).flatMap(([id, at]) => {
            const card = board.cards[id];
            return card
              ? [{ x: at.x + dx, y: at.y + dy, w: cardWidth(card), h: heightOf(id) }]
              : [];
          }),
        );
  if (!on || !dragged) {
    showGuides([]);
    return { x: dx, y: dy };
  }
  const snap = snapMove(
    dragged,
    targets({ cards: Object.keys(cards), sections: Object.keys(sections) }),
    distance(),
  );
  showGuides(snap.guides);
  return { x: dx + snap.dx, y: dy + snap.dy };
}

export function snapEdges(
  on: boolean,
  rect: Rect,
  edges: string,
  moving: Moving,
  min: { w: number; h: number },
  max?: { w: number },
): Rect {
  if (!on) {
    showGuides([]);
    return rect;
  }
  const snap = snapResize(rect, edges, targets(moving), distance(), min, max);
  showGuides(snap.guides);
  return snap.rect;
}
