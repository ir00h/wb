import type { Board, Card, Section } from "./types";

export const CARD_WIDTH = 236;
export const NOTE_WIDTH = 300;
export const NOTE_HEIGHT = 130;
export const GAP = 14;
export const PAD = 20;
export const SECTION_HEADER = PAD;
export const SECTION_LABEL = 34;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CardHeights = (id: string) => number;

export const cardWidth = (card: Card): number => card.w ?? CARD_WIDTH;

export function cardRect(card: Card, height: number): Rect {
  return { x: card.x, y: card.y, w: cardWidth(card), h: height };
}

export const area = (r: Rect): number => r.w * r.h;
export const right = (r: Rect): number => r.x + r.w;
export const bottom = (r: Rect): number => r.y + r.h;
export const centre = (r: Rect): { x: number; y: number } => ({
  x: r.x + r.w / 2,
  y: r.y + r.h / 2,
});

export function contains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= right(r) && y >= r.y && y <= bottom(r);
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);
}

export function liveCards(board: Pick<Board, "cards">): [string, Card][] {
  return Object.entries(board.cards).filter(([, card]) => !card.deleted);
}

export function sectionAt(
  sections: Record<string, Section>,
  x: number,
  y: number,
  skip?: string,
  largerThan?: number,
): string | null {
  let best: { id: string; area: number } | null = null;
  for (const [id, section] of Object.entries(sections)) {
    if (id === skip || !contains(section, x, y)) continue;
    const size = area(section);
    if (largerThan !== undefined && size <= largerThan) continue;
    if (best === null || size < best.area) best = { id, area: size };
  }
  return best?.id ?? null;
}

export function newNoteRect(
  sections: Record<string, Section>,
  x: number,
  y: number,
): { x: number; y: number; w: number } {
  const id = sectionAt(sections, x, y);
  const note = { x: x - NOTE_WIDTH / 2, y: y - 30, w: NOTE_WIDTH };
  const section = id ? sections[id] : undefined;
  if (!section) return note;
  const room = { x: section.x + PAD, y: section.y + SECTION_HEADER, w: section.w - 2 * PAD };
  note.w = Math.max(CARD_WIDTH, Math.min(NOTE_WIDTH, room.w));
  note.x = Math.max(room.x, Math.min(x - note.w / 2, room.x + room.w - note.w));
  note.y = Math.max(room.y, Math.min(note.y, bottom(section) - PAD - NOTE_HEIGHT));
  return note;
}

export function sectionOfCard(board: Pick<Board, "cards" | "sections">, id: string): string | null {
  const section = board.cards[id]?.section;
  return section && board.sections[section] ? section : null;
}

export function parentSection(sections: Record<string, Section>, id: string): string | null {
  const parent = sections[id]?.parent;
  if (!parent || parent === id || !sections[parent]) return null;
  for (
    let at: string | undefined = parent, guard = 0;
    at && guard < 32;
    at = sections[at]?.parent, guard++
  )
    if (at === id) return null;
  return parent;
}

export function sectionPath(sections: Record<string, Section>, id: string | null): string[] {
  const names: string[] = [];
  for (let at = id, guard = 0; at && guard < 20; at = parentSection(sections, at), guard++) {
    const section = sections[at];
    if (!section) break;
    names.unshift(section.name);
  }
  return names;
}

export interface Membership {
  ofCard: Record<string, string | null>;
  ofSection: Record<string, string | null>;
}

export function membership(board: Pick<Board, "cards" | "sections">): Membership {
  const ofCard: Membership["ofCard"] = {};
  for (const [id, card] of Object.entries(board.cards))
    if (!card.deleted) ofCard[id] = sectionOfCard(board, id);
  const ofSection: Membership["ofSection"] = {};
  for (const id of Object.keys(board.sections)) ofSection[id] = parentSection(board.sections, id);
  return { ofCard, ofSection };
}

export function isWithin(members: Membership, section: string | null, ancestor: string): boolean {
  for (let at = section, guard = 0; at && guard < 20; at = members.ofSection[at] ?? null, guard++)
    if (at === ancestor) return true;
  return false;
}

export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map(right)) - x, h: Math.max(...rects.map(bottom)) - y };
}

export function boardBounds(board: Board, heights: CardHeights): Rect | null {
  return boundsOf([
    ...liveCards(board).map(([id, card]) => cardRect(card, heights(id))),
    ...Object.values(board.sections),
  ]);
}

export function cardsBounds(
  board: Board,
  heights: CardHeights,
  ids: readonly string[],
): Rect | null {
  return boundsOf(
    ids.flatMap((id) => {
      const card = board.cards[id];
      return card && !card.deleted ? [cardRect(card, heights(id))] : [];
    }),
  );
}

export function sectionUnderCard(
  board: Pick<Board, "cards" | "sections">,
  id: string,
  heights: CardHeights,
): string | null {
  const card = board.cards[id];
  if (!card) return null;
  const c = centre(cardRect(card, heights(id)));
  return sectionAt(board.sections, c.x, c.y);
}

export function sectionUnderSection(
  sections: Record<string, Section>,
  id: string,
  skip: ReadonlySet<string> = new Set([id]),
): string | null {
  const section = sections[id];
  if (!section) return null;
  const c = centre(section);
  const own = area(section);
  let best: { id: string; area: number } | null = null;
  for (const [other, box] of Object.entries(sections)) {
    const size = area(box);
    if (skip.has(other) || other === id || size <= own || !contains(box, c.x, c.y)) continue;
    if (best === null || size < best.area) best = { id: other, area: size };
  }
  return best?.id ?? null;
}

export function readingOrder(a: Rect, b: Rect, rowHeight = 200): number {
  return Math.round(a.y / rowHeight) - Math.round(b.y / rowHeight) || a.x - b.x || a.y - b.y;
}
