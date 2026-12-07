import type { CardHeights } from "./geometry";
import { liveCards, sectionOfCard } from "./geometry";
import { placeCard } from "./layout";
import { byStackPlace } from "./order";
import { moveNode, orderAt } from "./placement";
import { cardLabel } from "./text";
import type { Board, Card } from "./types";

export const stackKey = (section: string | null, name: string): string =>
  `${section ?? ""}/${name}`;

export interface Stack {
  key: string;
  section: string | null;
  name: string;
  cards: string[];
  open: boolean;
}

export function stacksOf(board: Pick<Board, "cards" | "sections" | "ui">): {
  stacks: Map<string, Stack>;
  ofCard: Map<string, Stack>;
} {
  const stacks = new Map<string, Stack>();
  const ofCard = new Map<string, Stack>();
  const members = new Map<Stack, [string, Card][]>();
  for (const [id, card] of liveCards(board)) {
    if (!card.stack) continue;
    const section = sectionOfCard(board, id);
    const key = stackKey(section, card.stack);
    let stack = stacks.get(key);
    if (!stack) {
      stack = { key, section, name: card.stack, cards: [], open: !!board.ui.openStacks?.[key] };
      stacks.set(key, stack);
    }
    const stacked = members.get(stack) ?? [];
    stacked.push([id, card]);
    members.set(stack, stacked);
    ofCard.set(id, stack);
  }
  for (const [stack, stacked] of members) {
    stacked.sort(([, a], [, b]) => byStackPlace(a, b));
    stack.cards.push(...stacked.map(([id]) => id));
  }
  return { stacks, ofCard };
}

export const stackOfCard = (
  board: Pick<Board, "cards" | "sections" | "ui">,
  id: string,
): Stack | null => stacksOf(board).ofCard.get(id) ?? null;

export function freeStackName(board: Board, section: string | null, wanted: string): string {
  const base = wanted.replace(/\s+/g, " ").trim().slice(0, 60) || "Stack";
  const taken = new Set(
    [...stacksOf(board).stacks.values()]
      .filter((s) => s.section === section)
      .map((s) => s.name.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

export function joinStack(
  board: Board,
  heights: CardHeights,
  ids: readonly string[],
  onto: string,
  name?: string,
): boolean {
  const target = board.cards[onto];
  if (!target || target.deleted) return false;
  const section = sectionOfCard(board, onto);
  const existing = target.stack;
  const stackName = existing ?? freeStackName(board, section, name ?? cardLabel(target));
  let changed = false;
  if (!existing) {
    target.stack = stackName;
    delete target.order;
    changed = true;
  }
  for (const id of ids) {
    const card = board.cards[id];
    if (!card || card.deleted || id === onto) continue;
    if (sectionOfCard(board, id) !== section)
      moveNode(board, heights, { kind: "card", id }, section);
    if (card.stack === stackName) continue;
    card.stack = stackName;
    delete card.order;
    [card.x, card.y] = [target.x, target.y];
    changed = true;
  }
  return changed;
}

export function makeStack(
  board: Board,
  heights: CardHeights,
  ids: readonly string[],
  name: string,
): boolean {
  const live = ids.flatMap((id): [string, Card][] => {
    const card = board.cards[id];
    return card && !card.deleted ? [[id, card]] : [];
  });
  const [head] = live;
  if (!head) return false;
  const [firstId, first] = head;
  const liveIds = live.map(([id]) => id);
  const section = sectionOfCard(board, firstId);
  const wanted = name.replace(/\s+/g, " ").trim() || cardLabel(first);
  const there = [...stacksOf(board).stacks.values()].find(
    (s) => s.section === section && s.name.toLowerCase() === wanted.toLowerCase(),
  );
  const onto = there?.cards[0];
  if (onto !== undefined) return joinStack(board, heights, liveIds, onto);
  const changed = first.stack !== wanted;
  if (first.stack !== wanted) {
    first.stack = wanted;
    delete first.order;
  }
  return joinStack(board, heights, liveIds.slice(1), firstId) || changed;
}

export function unstack(
  board: Board,
  heights: CardHeights,
  ids: readonly string[],
  stay = false,
): boolean {
  let changed = false;
  for (const id of ids) {
    const card = board.cards[id];
    if (!card || card.deleted || !card.stack) continue;
    delete card.stack;
    delete card.order;
    if (!stay) placeCard(board, heights, id, sectionOfCard(board, id));
    changed = true;
  }
  return changed;
}

export function renameStack(board: Board, key: string, name: string): boolean {
  const stack = stacksOf(board).stacks.get(key);
  const wanted = name.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!stack || !wanted || wanted === stack.name) return false;
  for (const id of stack.cards) {
    const card = board.cards[id];
    if (card) card.stack = wanted;
  }
  if (board.ui.openStacks?.[key]) {
    const open = { ...board.ui.openStacks };
    delete open[key];
    open[stackKey(stack.section, wanted)] = true;
    board.ui.openStacks = open;
  }
  return true;
}

export function reorderInStack(board: Board, id: string, index: number): boolean {
  const before = board.cards[id]?.order;
  orderAt(board, id, index);
  return board.cards[id]?.order !== before;
}

export function followStack(
  board: Board,
  heights: CardHeights,
  id: string,
  before: string | undefined,
): void {
  const card = board.cards[id];
  if (!card || card.deleted || card.stack === before) return;
  if (card.stack) {
    const section = sectionOfCard(board, id);
    const other = liveCards(board).find(
      ([otherId, c]) =>
        otherId !== id && c.stack === card.stack && sectionOfCard(board, otherId) === section,
    );
    if (other) [card.x, card.y] = [other[1].x, other[1].y];
  } else placeCard(board, heights, id, sectionOfCard(board, id));
}
