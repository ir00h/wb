import type { CardHeights } from "./geometry";
import { placeCard } from "./layout";
import { placeRules } from "./rules";
import { moveToSection } from "./sections";
import { followStack } from "./stacks";
import type { Board, Card, NoteContent, OutsideChange } from "./types";

export function placeLoadedCards(
  board: Board,
  heights: CardHeights,
  defaultSection: string | null = null,
): void {
  for (const [id, card] of Object.entries(board.cards)) {
    const { unplaced, requestedSection } = card;
    delete card.unplaced;
    delete card.requestedSection;
    if (card.deleted) continue;
    if (requestedSection !== undefined)
      moveToSection(board, heights, id, requestedSection, !unplaced);
    else if (unplaced && card.kind === "rules") placeRules(board, heights, id);
    else if (unplaced) placeCard(board, heights, id, defaultSection);
  }
  const spots = new Set<string>();
  for (const [id, card] of Object.entries(board.cards)) {
    if (card.deleted || card.stack) continue;
    const spot = `${card.section ?? ""}@${card.x},${card.y}`;
    if (spots.has(spot))
      placeCard(
        board,
        heights,
        id,
        card.section && board.sections[card.section] ? card.section : null,
      );
    else spots.add(spot);
  }
}

export function withNote(card: Card | undefined, note: NoteContent): Card {
  const next: Card = {
    ...(card ?? { x: 0, y: 0 }),
    tags: [...note.tags],
    title: note.title,
    body: note.body,
    source: note.source,
  };
  if (note.kind) next.kind = note.kind;
  else delete next.kind;
  if (note.board) next.board = note.board;
  if (note.extra?.length) next.extra = note.extra.map(([key, value]) => [key, value]);
  else delete next.extra;
  if (note.stack) next.stack = note.stack;
  else delete next.stack;
  if (typeof note.order === "number") next.order = note.order;
  else delete next.order;
  if (typeof note.created === "number") next.created = note.created;
  delete next.deleted;
  delete next.deletedAt;
  return next;
}

export function applyOutsideChanges(
  board: Board,
  heights: CardHeights,
  changes: OutsideChange[],
  now = Date.now(),
  defaultSection: string | null = null,
): void {
  for (const outside of changes) {
    const card = board.cards[outside.id];
    if (outside.type === "removed") {
      if (card && !card.deleted) {
        card.deleted = true;
        card.deletedAt = now;
      }
      continue;
    }
    if (outside.type === "updated" && (!card || card.deleted)) continue;
    const stackBefore = card?.stack;
    board.cards[outside.id] = withNote(card, outside);
    if (!card && outside.section === undefined && outside.kind === "rules")
      placeRules(board, heights, outside.id);
    else if (!card && outside.section === undefined)
      placeCard(board, heights, outside.id, defaultSection);
    else if (!card) moveToSection(board, heights, outside.id, outside.section ?? "", false);
    else if (outside.section !== undefined)
      moveToSection(board, heights, outside.id, outside.section);
    followStack(board, heights, outside.id, card ? stackBefore : undefined);
  }
}
