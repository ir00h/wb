import { stacksOf } from "../domain/stacks";
import type { Board } from "../domain/types";

let last: {
  cards: Board["cards"];
  sections: Board["sections"];
  open: Board["ui"]["openStacks"];
  index: ReturnType<typeof stacksOf>;
} | null = null;

export function stackIndex(board: Board): ReturnType<typeof stacksOf> {
  if (
    !last ||
    last.cards !== board.cards ||
    last.sections !== board.sections ||
    last.open !== board.ui.openStacks
  ) {
    last = {
      cards: board.cards,
      sections: board.sections,
      open: board.ui.openStacks,
      index: stacksOf(board),
    };
  }
  return last.index;
}
