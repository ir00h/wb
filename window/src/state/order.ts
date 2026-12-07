import { isShown } from "../domain/filter";
import { membership } from "../domain/geometry";
import { neighbour, noteOrder } from "../domain/order";
import type { Board } from "../domain/types";
import type { AppState } from "./store";

let last: { cards: Board["cards"]; sections: Board["sections"]; order: string[] } | null = null;

function orderOf(board: Board): string[] {
  if (!last || last.cards !== board.cards || last.sections !== board.sections) {
    last = {
      cards: board.cards,
      sections: board.sections,
      order: noteOrder(board, membership(board)),
    };
  }
  return last.order;
}

export function openNeighbour(
  state: Pick<AppState, "board" | "open" | "search">,
  step: 1 | -1,
): string | null {
  const { board, open } = state;
  if (!board || open?.type !== "card") return null;
  const query = state.search.trim().toLowerCase();
  const filter = board.ui.filter;
  return neighbour(orderOf(board), open.id, step, (id) => {
    const card = board.cards[id];
    return !!card && isShown(card, query, filter);
  });
}
