import { backend } from "../bridge";
import { liveCards } from "../domain/geometry";
import { newId } from "../domain/ids";
import { withNote } from "../domain/notes";
import type { Node } from "../domain/placement";
import { dropCards, moveNode } from "../domain/placement";
import { cardSectionPath } from "../domain/sections";
import type { NoteRef } from "../domain/transfer";
import type { CopiedNote, NoteCopy } from "../domain/types";
import { showNotice } from "./actions";
import { heightOf } from "./heights";
import { adjust, change, currentBoardId, finishStep, settle } from "./session";
import { currentBoard, useApp } from "./store";

export function moveInOutline(
  nodes: readonly Node[],
  parent: string | null,
  index?: number,
): boolean {
  let moved = false;
  finishStep();
  change((board) => {
    let at = index;
    for (const node of nodes) {
      moved =
        moveNode(board, heightOf, node, parent, node.kind === "card" ? at : undefined) || moved;
      if (node.kind === "card" && at !== undefined) at++;
    }
  });
  if (moved) settle();
  return moved;
}

const CASCADE = 24;

export function pasteNotes(refs: readonly NoteRef[], at: { x: number; y: number }): string[] {
  const boardId = currentBoardId();
  const board = currentBoard();
  const taken: Record<string, unknown> = { ...board.cards };
  const pasted: { ref: NoteRef; id: string }[] = [];
  for (const ref of refs) {
    const source = board.cards[ref.id];
    if (ref.board === boardId && (!source || source.deleted)) continue;
    const id = newId("c", taken);
    taken[id] = true;
    pasted.push({ ref, id });
  }
  if (!pasted.length) return [];
  finishStep();
  change((draft) => {
    pasted.forEach(({ ref, id }, index) => {
      const here = ref.board === boardId ? draft.cards[ref.id] : undefined;
      const words = here
        ? {
            tags: [...here.tags],
            title: here.title,
            body: here.body,
            source: here.source,
            ...(here.kind && here.kind !== "rules" ? { kind: here.kind } : {}),
          }
        : { tags: [], title: "", body: "", source: "" };
      draft.cards[id] = {
        ...words,
        ...(here?.w ? { w: here.w } : {}),
        x: at.x + index * CASCADE,
        y: at.y + index * CASCADE,
        copying: true,
      };
    });
    dropCards(
      draft,
      heightOf,
      pasted.map(({ id }) => id),
    );
  });
  useApp.setState({ selected: pasted.map(({ id }) => id) });
  settle();
  const now = currentBoard();
  const byBoard = new Map<string, NoteCopy[]>();
  for (const { ref, id } of pasted) {
    const here = ref.board === boardId ? now.cards[ref.id] : undefined;
    const request: NoteCopy = {
      of: ref.id,
      id,
      ...(here
        ? {
            note: {
              tags: here.tags,
              title: here.title,
              body: here.body,
              source: here.source,
              ...(here.kind === undefined ? {} : { kind: here.kind }),
              ...(here.extra === undefined ? {} : { extra: here.extra }),
            },
          }
        : {}),
      section: cardSectionPath(now, id),
    };
    byBoard.set(ref.board, [...(byBoard.get(ref.board) ?? []), request]);
  }
  for (const [from, requests] of byBoard) {
    const shown = new Map(requests.map((request) => [request.of, request.id]));
    backend.copyNotes(from, boardId, requests).then(
      (written) => pastesWritten(boardId, shown, written),
      (error) => {
        pastesFailed(boardId, [...shown.values()]);
        showNotice(`Nothing was pasted: ${String(error).replace(/^Error: /, "")}`);
      },
    );
  }
  return pasted.map(({ id }) => id);
}

function pastesWritten(boardId: string, shown: Map<string, string>, written: CopiedNote[]): void {
  if (useApp.getState().boardId !== boardId) return;
  const renamed = new Map<string, string>();
  adjust((board) => {
    for (const { of, id, section: _section, ...says } of written) {
      const at = shown.get(of);
      if (!at || !board.cards[at]) continue;
      const { copying: _copying, ...card } = withNote(board.cards[at], says);
      delete board.cards[at];
      board.cards[id] = card;
      if (at !== id) renamed.set(at, id);
    }
    for (const id of shown.values()) if (board.cards[id]?.copying) delete board.cards[id];
  });
  if (renamed.size)
    useApp.setState((state) => {
      state.selected = state.selected.map((id) => renamed.get(id) ?? id);
    });
  settle();
}

function pastesFailed(boardId: string, ids: string[]): void {
  if (useApp.getState().boardId !== boardId) return;
  adjust((board) => {
    for (const id of ids) delete board.cards[id];
  });
  useApp.setState((state) => {
    state.selected = state.selected.filter((id) => !ids.includes(id));
  });
}

export const refsOf = (ids: readonly string[]): NoteRef[] => {
  const { boardId, board } = useApp.getState();
  if (!boardId || !board) return [];
  const live = new Set(liveCards(board).map(([id]) => id));
  return ids.filter((id) => live.has(id)).map((id) => ({ board: boardId, id }));
};
