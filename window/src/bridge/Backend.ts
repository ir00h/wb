import type { BoardConfig, ConfigEdit } from "../domain/config";
import type { Backlink, FileOpening, StarterRules, WorkspaceHit } from "../domain/outside";
import type {
  Board,
  BoardInfo,
  CopiedNote,
  MergeDraft,
  NoteContent,
  NoteCopy,
  NoteHistory,
  OutsideChange,
} from "../domain/types";

export interface Backend {
  workspacePath(): Promise<string>;
  chooseWorkspace(): Promise<string | null>;

  listBoards(): Promise<BoardInfo[]>;
  loadBoard(id: string): Promise<Board>;
  saveBoard(id: string, board: Board): Promise<void>;
  copyNotes(board: string, to: string, copies: NoteCopy[]): Promise<CopiedNote[]>;
  noteHistory(board: string, id: string): Promise<NoteHistory>;
  noteVersion(board: string, id: string, v: string): Promise<NoteContent>;
  sealNote(board: string, id: string): Promise<void>;
  setHead(board: string, id: string, v: string): Promise<NoteContent>;
  mergeDraft(board: string, id: string, a: string, b: string): Promise<MergeDraft>;
  mergeVersions(
    board: string,
    id: string,
    a: string,
    b: string,
    text: string,
  ): Promise<NoteContent>;
  createBoard(parent: string | null, name: string): Promise<string>;
  deleteBoard(id: string): Promise<void>;
  duplicateBoard(id: string): Promise<string>;

  loadConfig(board: string): Promise<BoardConfig | null>;
  updateConfig(board: string, edit: ConfigEdit): Promise<BoardConfig>;

  noteTitles(board: string): Promise<Record<string, string>>;
  noteFile(board: string, id: string): Promise<string | null>;
  foreignWorkspace(): Promise<string | null>;
  namedBoard(): Promise<string | null>;
  backlinks(board: string, id: string): Promise<Backlink[]>;
  searchNotes(text: string, except: string | null, limit: number): Promise<WorkspaceHit[]>;

  saveImage(board: string, extension: string, bytes: Uint8Array): Promise<string>;
  readImage(board: string, name: string): Promise<Blob>;

  openLink(address: string): Promise<void>;
  openBoardFile(board: string, path: string): Promise<FileOpening>;

  onNotesChanged(handler: (board: string, changes: OutsideChange[]) => void): () => void;

  onConfigChanged(handler: (board: string) => void): () => void;

  renameBoard(id: string, name: string): Promise<void>;
  onBoardsChanged(handler: (boards: BoardInfo[]) => void): () => void;
  onBoardRenamed(handler: (board: string, name: string) => void): () => void;
  onBoardHealth(handler: (board: string, problem: string | null) => void): () => void;
  recheck(board: string | null): Promise<void>;

  starterRules(board: string): Promise<StarterRules>;
}
