import { intentOf } from "../domain/config";
import { membership } from "../domain/geometry";
import type { View } from "../domain/intent";
import { effectiveIntent } from "../domain/intent";
import type { Board } from "../domain/types";
import type { AppState } from "./store";

let last: {
  cards: Board["cards"];
  sections: Board["sections"];
  ofCard: Record<string, string | null>;
} | null = null;

export function sectionsOfCards(board: Board): Record<string, string | null> {
  if (!last || last.cards !== board.cards || last.sections !== board.sections) {
    last = { cards: board.cards, sections: board.sections, ofCard: membership(board).ofCard };
  }
  return last.ofCard;
}

export function viewOfCard(state: Pick<AppState, "board" | "config">, id: string): View {
  const { board, config } = state;
  const views = (layout: { view?: unknown } | undefined) =>
    layout?.view !== undefined && layout.view !== "cards";
  if (
    !board ||
    !config ||
    !(views(config.layout) || config.sections?.some((section) => views(section.layout)))
  )
    return "cards";
  const section = sectionsOfCards(board)[id];
  return section ? intentOf(config, section).view : effectiveIntent(config.layout, []).view;
}
