import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import type { BoardConfig } from "../domain/config";
import { boardHue } from "../domain/config";
import type { BoardHistory } from "../domain/history";
import { EMPTY_HISTORY } from "../domain/history";
import type { Recent } from "../domain/palette";
import type { Board, BoardInfo, MergeDraft, NoteContent, NoteHistory } from "../domain/types";

export type OpenItem =
  | { type: "card"; id: string }
  | { type: "section"; id: string }
  | { type: "settings" };

export interface AppState {
  status: "loading" | "ready" | "error";
  error: string;
  workspace: string;
  boards: BoardInfo[];
  boardId: string | null;
  board: Board | null;
  history: BoardHistory;
  config: BoardConfig | null;

  selected: string[];
  open: OpenItem | null;
  preview: boolean;
  editing: string | null;
  fullScreen: boolean;
  noteTrail: { board: string; id: string }[];
  search: string;
  notice: string;
  recent: Recent[];

  layout: "estimated" | "settled";
  save: "saved" | "saving" | "error";
  saveError: string;
  canUndo: boolean;
  canRedo: boolean;
  versions: VersionsView | null;
  historyChanged: number;
}

export interface VersionsView {
  board: string;
  note: string;
  history: NoteHistory;
  shown: string;
  content: NoteContent | null;
  merging: MergeDraft | null;
  error: string;
}

export const useApp = create<AppState>()(
  immer(() => ({
    status: "loading",
    error: "",
    workspace: "",
    boards: [],
    boardId: null,
    board: null,
    history: EMPTY_HISTORY,
    config: null,
    selected: [],
    open: null,
    preview: true,
    editing: null,
    fullScreen: false,
    noteTrail: [],
    search: "",
    notice: "",
    recent: [],
    layout: "estimated",
    save: "saved",
    saveError: "",
    canUndo: false,
    canRedo: false,
    versions: null,
    historyChanged: 0,
  })),
);

export function currentBoard(): Board {
  const board = useApp.getState().board;
  if (!board) throw new Error("no board is open");
  return board;
}

export function hueOfBoard(
  state: Pick<AppState, "boardId" | "config" | "boards">,
  id: string,
): number | undefined {
  return id === state.boardId
    ? boardHue(state.config)
    : boardHue(state.boards.find((board) => board.id === id));
}
