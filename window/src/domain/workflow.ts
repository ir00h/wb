import type { BoardConfig } from "./config";
import type { CardHeights } from "./geometry";
import { sectionOfCard } from "./geometry";
import { moveNode } from "./placement";
import type { Board } from "./types";

export function nextSectionOf(
  config: BoardConfig | null,
  board: Pick<Board, "sections">,
  section: string | null,
): string | null {
  if (!section) return null;
  const next = config?.sections?.find((entry) => entry.id === section)?.next;
  return next && next !== section && board.sections[next] ? next : null;
}

export interface MovedOn {
  moved: string[];
  stayed: string[];
}

export function moveToNext(
  board: Board,
  heights: CardHeights,
  config: BoardConfig | null,
  ids: readonly string[],
): MovedOn {
  const plan = ids
    .filter((id) => board.cards[id] && !board.cards[id].deleted)
    .map((id) => [id, nextSectionOf(config, board, sectionOfCard(board, id))] as const);
  const out: MovedOn = { moved: [], stayed: [] };
  for (const [id, next] of plan) {
    if (next && moveNode(board, heights, { kind: "card", id }, next)) out.moved.push(id);
    else out.stayed.push(id);
  }
  return out;
}
