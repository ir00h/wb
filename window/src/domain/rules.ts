import type { CardHeights } from "./geometry";
import { boardBounds, cardWidth } from "./geometry";
import type { Board } from "./types";

export const RULES_GAP = 80;

export function rulesCardOf(board: Board): string | null {
  const found = Object.entries(board.cards)
    .filter(([, card]) => card.kind === "rules" && !card.deleted)
    .map(([id]) => id)
    .sort();
  return found[0] ?? null;
}

export function rulesText(board: Board): string | null {
  const id = rulesCardOf(board);
  const card = id ? board.cards[id] : undefined;
  if (!card) return null;
  const { title, body } = card;
  return [title.trim() && `# ${title.trim()}`, body.trim()].filter(Boolean).join("\n\n") || null;
}

export function placeRules(board: Board, heights: CardHeights, id: string): void {
  const card = board.cards[id];
  if (!card) return;
  delete card.section;
  delete card.stack;
  delete card.order;
  const bounds = boardBounds(
    { ...board, cards: { ...board.cards, [id]: { ...card, deleted: true } } },
    heights,
  );
  [card.x, card.y] = bounds ? [bounds.x - cardWidth(card) - RULES_GAP, bounds.y] : [0, 0];
}
