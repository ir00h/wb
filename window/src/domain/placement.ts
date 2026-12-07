import type { CardHeights } from "./geometry";
import {
  isWithin,
  liveCards,
  membership,
  parentSection,
  sectionOfCard,
  sectionUnderCard,
  sectionUnderSection,
} from "./geometry";
import { moveSectionInto, placeCard } from "./layout";
import { byPlace, byStackPlace } from "./order";
import type { Board } from "./types";
import { BOARD_VERSION } from "./types";

export const ORDER_STEP = 1024;
const MIN_GAP = 1e-6;

export type Node = { kind: "card"; id: string } | { kind: "section"; id: string };

export function containerCards(
  board: Pick<Board, "cards" | "sections">,
  section: string | null,
  stack: string | null = null,
): string[] {
  return liveCards(board)
    .filter(([id, card]) => sectionOfCard(board, id) === section && (card.stack ?? null) === stack)
    .sort(([, a], [, b]) => (stack === null ? byPlace(a, b) : byStackPlace(a, b)))
    .map(([id]) => id);
}

function number(board: Board, ids: readonly string[]): void {
  for (const [index, id] of ids.entries()) {
    const card = board.cards[id];
    if (card) card.order = (index + 1) * ORDER_STEP;
  }
}

export function orderAt(board: Board, id: string, index: number): void {
  const card = board.cards[id];
  if (!card || card.deleted) return;
  const others = containerCards(board, sectionOfCard(board, id), card.stack ?? null).filter(
    (other) => other !== id,
  );
  const at = Math.max(0, Math.min(Math.round(index), others.length));
  const orders = others.map((other) => board.cards[other]?.order);
  if (orders.some((order) => order === undefined)) {
    number(board, [...others.slice(0, at), id, ...others.slice(at)]);
    return;
  }
  const before = at > 0 ? orders[at - 1] : undefined;
  const after = at < others.length ? orders[at] : undefined;
  if (before === undefined) card.order = after === undefined ? ORDER_STEP : after - ORDER_STEP;
  else if (after === undefined) card.order = before + ORDER_STEP;
  else if (after - before < MIN_GAP)
    number(board, [...others.slice(0, at), id, ...others.slice(at)]);
  else card.order = (before + after) / 2;
}

export function moveNode(
  board: Board,
  heights: CardHeights,
  node: Node,
  parent: string | null,
  index?: number,
): boolean {
  const target = parent && board.sections[parent] ? parent : null;
  if (node.kind === "section") {
    if (!board.sections[node.id] || parentSection(board.sections, node.id) === target) return false;
    if (target && isWithin(membership(board), target, node.id)) return false;
    moveSectionInto(board, heights, node.id, target);
    return true;
  }
  const card = board.cards[node.id];
  if (!card || card.deleted) return false;
  let changed = false;
  if (sectionOfCard(board, node.id) !== target) {
    delete card.stack;
    delete card.order;
    placeCard(board, heights, node.id, target);
    changed = true;
  }
  if (index !== undefined) {
    const before = card.order;
    orderAt(board, node.id, index);
    changed ||= card.order !== before;
  }
  return changed;
}

export function dropCards(board: Board, heights: CardHeights, ids: readonly string[]): string[] {
  const moved: string[] = [];
  for (const id of ids) {
    const card = board.cards[id];
    if (!card || card.deleted) continue;
    const under = sectionUnderCard(board, id, heights);
    if (under === sectionOfCard(board, id)) continue;
    if (under) card.section = under;
    else delete card.section;
    delete card.stack;
    delete card.order;
    moved.push(id);
  }
  return moved;
}

export function dropSection(board: Board, id: string): boolean {
  const section = board.sections[id];
  if (!section) return false;
  const members = membership(board);
  const inside = new Set(
    Object.keys(board.sections).filter((other) => isWithin(members, other, id)),
  );
  const under = sectionUnderSection(board.sections, id, inside);
  if (under === parentSection(board.sections, id)) return false;
  if (under) section.parent = under;
  else delete section.parent;
  return true;
}

export function placeNewSection(board: Board, heights: CardHeights, id: string): void {
  const section = board.sections[id];
  if (!section) return;
  dropSection(board, id);
  const parent = parentSection(board.sections, id);
  for (const [cardId, card] of Object.entries(board.cards)) {
    if (card.deleted || sectionOfCard(board, cardId) !== parent) continue;
    if (
      sectionUnderCard({ cards: board.cards, sections: { [id]: section } }, cardId, heights) === id
    )
      wrapCards(board, id, [cardId]);
  }
  for (const [other, box] of Object.entries(board.sections)) {
    if (other === id || parentSection(board.sections, other) !== parent) continue;
    if (sectionUnderSection({ [id]: section, [other]: box }, other) === id) box.parent = id;
  }
}

export function wrapCards(board: Board, section: string, ids: readonly string[]): void {
  if (!board.sections[section]) return;
  for (const id of ids) {
    const card = board.cards[id];
    if (!card || card.deleted || card.section === section) continue;
    card.section = section;
    delete card.stack;
    delete card.order;
  }
}

export function migrateMembership(board: Board, heights: CardHeights): boolean {
  if ((board.version ?? 1) >= BOARD_VERSION) return false;
  const parents = Object.entries(board.sections).map(
    ([id, section]) => [section, sectionUnderSection(board.sections, id)] as const,
  );
  for (const [section, parent] of parents) {
    if (parent) section.parent = parent;
    else delete section.parent;
  }
  for (const [id, card] of Object.entries(board.cards)) {
    if (card.deleted) continue;
    const section = sectionUnderCard(board, id, heights);
    if (section) card.section = section;
    else delete card.section;
  }
  board.version = BOARD_VERSION;
  return true;
}
