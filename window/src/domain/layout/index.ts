import type { CardHeights, Membership, Rect } from "../geometry";
import {
  boardBounds,
  bottom,
  CARD_WIDTH,
  cardsBounds,
  cardWidth,
  GAP,
  isWithin,
  liveCards,
  membership,
  PAD,
  parentSection,
  right,
  SECTION_HEADER,
  SECTION_LABEL,
} from "../geometry";
import type { Board } from "../types";
import { MIN_SECTION_SIZE, titleWidth } from "./engine";

export type { LayoutInput, Placed } from "./engine";
export {
  ARRANGE_GAP,
  applyLayout,
  ESTIMATED_CARD_HEIGHT,
  layout,
  MIN_TIDY_HEIGHT,
  MIN_TIDY_WIDTH,
  relayout,
  titleWidth,
  widthForColumns,
} from "./engine";

export function shiftSection(
  board: Board,
  members: Membership,
  id: string,
  dx: number,
  dy: number,
): void {
  for (const [sectionId, section] of Object.entries(board.sections)) {
    if (isWithin(members, sectionId, id)) {
      section.x += dx;
      section.y += dy;
    }
  }
  for (const [cardId, card] of liveCards(board)) {
    if (isWithin(members, members.ofCard[cardId] ?? null, id)) {
      card.x += dx;
      card.y += dy;
    }
  }
}

function contentBottom(
  board: Board,
  heights: CardHeights,
  members: Membership,
  id: string,
  box: Rect,
): number {
  let lowest = box.y + SECTION_HEADER;
  for (const [cardId, card] of liveCards(board)) {
    if (members.ofCard[cardId] === id) lowest = Math.max(lowest, card.y + heights(cardId) + GAP);
  }
  for (const [childId, child] of Object.entries(board.sections)) {
    if (members.ofSection[childId] === id) lowest = Math.max(lowest, bottom(child) + GAP);
  }
  return lowest;
}

export function freeSpot(board: Board, heights: CardHeights): { x: number; y: number } {
  const bounds = boardBounds(board, heights);
  return bounds ? { x: right(bounds) + 140, y: bounds.y } : { x: 0, y: 0 };
}

export const MIN_COLUMN_CAP = 800;

export function placeCard(
  board: Board,
  heights: CardHeights,
  id: string,
  section: string | null,
): void {
  const card = board.cards[id];
  if (!card) return;
  const box = section ? board.sections[section] : undefined;
  if (!section || !box) {
    const spot = freeSpot(
      { ...board, cards: { ...board.cards, [id]: { ...card, deleted: true } } },
      heights,
    );
    [card.x, card.y] = [spot.x, spot.y];
    delete card.section;
    return;
  }
  const members = membership(board);
  const parent = members.ofSection[section] ?? null;
  const cap = Math.max(
    MIN_COLUMN_CAP,
    ...Object.entries(board.sections)
      .filter(([other]) => other !== section && (members.ofSection[other] ?? null) === parent)
      .map(([, s]) => s.h),
  );
  let top = box.y + SECTION_HEADER;
  for (const [childId, child] of Object.entries(board.sections))
    if (members.ofSection[childId] === section) top = Math.max(top, bottom(child) + GAP);
  const columns: { x: number; w: number; bottom: number }[] = [];
  for (const [otherId, other] of liveCards(board)) {
    if (otherId === id || members.ofCard[otherId] !== section) continue;
    const column = columns.find(
      (c) =>
        Math.min(c.x + c.w, other.x + cardWidth(other)) - Math.max(c.x, other.x) >
        Math.min(c.w, cardWidth(other)) * 0.4,
    );
    const end = other.y + heights(otherId) + GAP;
    if (column) column.bottom = Math.max(column.bottom, end);
    else columns.push({ x: other.x, w: cardWidth(other), bottom: Math.max(end, top) });
  }
  card.section = section;
  if (!columns.length) {
    [card.x, card.y] = [box.x + PAD, top];
    return;
  }
  const shortest = columns.reduce((a, b) => (b.bottom < a.bottom ? b : a));
  if (shortest.bottom + heights(id) + PAD - box.y <= cap) {
    [card.x, card.y] = [shortest.x, shortest.bottom];
    return;
  }
  const rightmost = Math.max(...columns.map((c) => c.x + c.w));
  [card.x, card.y] = [rightmost + GAP, top];
}

export const MIN_SECTION = MIN_SECTION_SIZE;

export function sectionAround(
  board: Board,
  heights: CardHeights,
  ids: readonly string[],
): Rect | null {
  const bounds = cardsBounds(board, heights, ids);
  if (!bounds) return null;
  const w = Math.max(MIN_SECTION.w, bounds.w + 2 * PAD);
  const h = Math.max(MIN_SECTION.h, bounds.h + SECTION_HEADER + PAD);
  return { x: bounds.x - PAD, y: bounds.y - SECTION_HEADER, w, h };
}

export const COLUMN = { w: CARD_WIDTH + 2 * PAD, h: 400 } as const;
export const COLUMN_GAP = 2 * PAD;

export function nextInRow(
  board: Board,
  heights: CardHeights,
  name: string,
  size: { w: number; h: number } = COLUMN,
): Rect {
  const w = Math.max(size.w, titleWidth(name));
  const top = Object.entries(board.sections)
    .filter(([id]) => parentSection(board.sections, id) === null)
    .map(([, s]) => s);
  if (!top.length) return { ...freeSpot(board, heights), w, h: size.h };
  const last = top.reduce((a, b) => (right(b) > right(a) ? b : a));
  const row = top.filter((s) => Math.abs(s.y - last.y) < 40).sort((a, b) => a.x - b.x);
  const gaps = row
    .flatMap((s, i) => {
      const previous = row[i - 1];
      return previous ? [s.x - right(previous)] : [];
    })
    .filter((gap) => gap > 0)
    .sort((a, b) => a - b);
  const gap = gaps[Math.floor(gaps.length / 2)] ?? COLUMN_GAP;
  return { x: right(last) + gap, y: last.y, w, h: Math.max(size.h, last.h) };
}

export function addSection(
  board: Board,
  heights: CardHeights,
  id: string,
  init: { name: string; note?: string; hue: number; parent?: string | null },
): void {
  const parent = init.parent && board.sections[init.parent] ? init.parent : null;
  let rect = nextInRow(board, heights, init.name, { w: 560, h: 280 });
  const p = parent ? board.sections[parent] : undefined;
  if (parent && p) {
    rect = {
      x: p.x + PAD,
      y: contentBottom(board, heights, membership(board), parent, p) + SECTION_LABEL,
      w: Math.max(300, p.w - 2 * PAD, titleWidth(init.name)),
      h: 190,
    };
  }
  board.sections[id] = {
    name: init.name,
    note: init.note ?? "",
    hue: init.hue,
    ...rect,
    ...(parent ? { parent } : {}),
  };
}

export function removeSectionBox(board: Board, id: string): void {
  const parent = parentSection(board.sections, id);
  for (const card of Object.values(board.cards)) {
    if (card.section !== id) continue;
    if (parent) card.section = parent;
    else delete card.section;
  }
  for (const [childId, child] of Object.entries(board.sections)) {
    if (childId === id || child.parent !== id) continue;
    if (parent) child.parent = parent;
    else delete child.parent;
  }
  delete board.sections[id];
}

export function addColumn(
  board: Board,
  heights: CardHeights,
  id: string,
  init: { name: string; note?: string; hue: number },
  after: string | null,
): void {
  const previous = after ? board.sections[after] : undefined;
  const rect = previous
    ? {
        x: right(previous) + COLUMN_GAP,
        y: previous.y,
        w: Math.max(COLUMN.w, titleWidth(init.name)),
        h: previous.h,
      }
    : nextInRow(board, heights, init.name);
  board.sections[id] = { name: init.name, note: init.note ?? "", hue: init.hue, ...rect };
}

export function moveSectionInto(
  board: Board,
  heights: CardHeights,
  id: string,
  parent: string | null,
): void {
  const section = board.sections[id];
  if (!section) return;
  const members = membership(board);
  let target: { x: number; y: number };
  const parentBox = parent ? board.sections[parent] : undefined;
  if (parent && parentBox) {
    if (isWithin(members, parent, id)) return;
    target = {
      x: parentBox.x + PAD,
      y: contentBottom(board, heights, members, parent, parentBox) + SECTION_LABEL,
    };
  } else {
    const inside = (sectionId: string | null) => isWithin(members, sectionId, id);
    const rest: Board = {
      ...board,
      sections: Object.fromEntries(Object.entries(board.sections).filter(([k]) => !inside(k))),
      cards: Object.fromEntries(
        Object.entries(board.cards).filter(([k]) => !inside(members.ofCard[k] ?? null)),
      ),
    };
    target = freeSpot(rest, heights);
  }
  shiftSection(board, members, id, target.x - section.x, target.y - section.y);
  if (parent && parentBox) section.parent = parent;
  else delete section.parent;
}

export function contentsOf(board: Board, id: string): { sections: string[]; cards: string[] } {
  const members = membership(board);
  return {
    sections: Object.keys(board.sections).filter((k) => isWithin(members, k, id)),
    cards: liveCards(board)
      .map(([cardId]) => cardId)
      .filter((cardId) => isWithin(members, members.ofCard[cardId] ?? null, id)),
  };
}
