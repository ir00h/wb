import { cardLabel } from "../domain/text";
import { keepFullScreen, open, select, showNotice } from "../state/actions";
import { noteTitles } from "../state/links";
import { openNeighbour } from "../state/order";
import { openBoard } from "../state/session";
import { useApp } from "../state/store";
import { onGoTo } from "../state/view";
import { goTo } from "./viewport";

onGoTo(goTo);

export function showItem(item: { type: "card" | "section"; id: string }): void {
  if (item.type === "card") select([item.id]);
  open(item);
  window.setTimeout(() => goTo(item), 0);
}

export async function followLink(board: string | null, id: string): Promise<void> {
  const state = useApp.getState();
  const { fullScreen, noteTrail, boardId: from, open: was } = state;
  const trail =
    fullScreen && from && was?.type === "card"
      ? [...noteTrail, { board: from, id: was.id }]
      : noteTrail;
  if (board && board !== state.boardId) {
    const info = state.boards.find((other) => other.id === board);
    if (!info) return showNotice(`There is no board “${board}”.`);
    const titles = await noteTitles(board);
    if (!titles || !(id in titles)) return showNotice(`There is no note “${id}” on ${info.name}.`);
    await openBoard(board);
    if (useApp.getState().boardId !== board) return;
  }
  const card = useApp.getState().board?.cards[id];
  if (!card) return showNotice(`There is no note “${id}” on this board.`);
  if (card.deleted)
    return showNotice(
      `“${cardLabel(card)}” was deleted. The ⋯ menu brings back the last deleted card.`,
    );
  showItem({ type: "card", id });
  if (fullScreen && board && board !== from) keepFullScreen(trail);
}

export function stepNote(step: 1 | -1): void {
  const state = useApp.getState();
  const id = openNeighbour(state, step);
  if (!id) return;
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest(".panel")) focused.blur();
  showItem({ type: "card", id });
  if (state.fullScreen) keepFullScreen(state.noteTrail);
}

export async function backToPreviousNote(): Promise<void> {
  const { noteTrail, boardId } = useApp.getState();
  const last = noteTrail[noteTrail.length - 1];
  if (!last) return;
  await followLink(last.board === boardId ? null : last.board, last.id);
  if (useApp.getState().fullScreen) keepFullScreen(noteTrail.slice(0, -1));
}
