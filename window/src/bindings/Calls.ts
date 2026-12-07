import type { ApplyOp } from "./ApplyOp";
import type { Backlink } from "./Backlink";
import type { BoardHealth } from "./BoardHealth";
import type { BoardId } from "./BoardId";
import type { BoardSnapshot } from "./BoardSnapshot";
import type { Boards } from "./Boards";
import type { BoardUpdate } from "./BoardUpdate";
import type { CloseAnswer } from "./CloseAnswer";
import type { CreateBoard } from "./CreateBoard";
import type { FileOpening } from "./FileOpening";
import type { MergeDraft } from "./MergeDraft";
import type { MergeVersions } from "./MergeVersions";
import type { NoteContent } from "./NoteContent";
import type { NoteHistory } from "./NoteHistory";
import type { NoteOfBoard } from "./NoteOfBoard";
import type { NoteTitles } from "./NoteTitles";
import type { OneBoard } from "./OneBoard";
import type { OpenBoard } from "./OpenBoard";
import type { OpenBoardFile } from "./OpenBoardFile";
import type { OpenLink } from "./OpenLink";
import type { Outcome } from "./Outcome";
import type { RenameBoard } from "./RenameBoard";
import type { SaveBoard } from "./SaveBoard";
import type { SearchNotes } from "./SearchNotes";
import type { StarterRules } from "./StarterRules";
import type { TwoVersions } from "./TwoVersions";
import type { UpdateConfig } from "./UpdateConfig";
import type { VersionOfNote } from "./VersionOfNote";
import type { WorkspaceHit } from "./WorkspaceHit";

export type Calls = {
  listBoards: { args: null, reply: Boards };
  openBoard: { args: OpenBoard, reply: BoardSnapshot };
  apply: { args: ApplyOp, reply: Outcome };
  answerClose: { args: CloseAnswer, reply: null };
  loadBoard: { args: OneBoard, reply: unknown };
  saveBoard: { args: SaveBoard, reply: null };
  loadConfig: { args: OneBoard, reply: unknown };
  updateConfig: { args: UpdateConfig, reply: unknown };
  workspacePath: { args: null, reply: string };
  createBoard: { args: CreateBoard, reply: BoardId };
  deleteBoard: { args: OneBoard, reply: null };
  duplicateBoard: { args: OneBoard, reply: BoardId };
  renameBoard: { args: RenameBoard, reply: null };
  noteTitles: { args: OneBoard, reply: NoteTitles };
  noteFile: { args: NoteOfBoard, reply: string | null };
  openLink: { args: OpenLink, reply: null };
  noteHistory: { args: NoteOfBoard, reply: NoteHistory };
  noteVersion: { args: VersionOfNote, reply: NoteContent };
  sealNote: { args: NoteOfBoard, reply: boolean };
  moveHead: { args: VersionOfNote, reply: NoteContent };
  mergeDraft: { args: TwoVersions, reply: MergeDraft };
  mergeVersions: { args: MergeVersions, reply: NoteContent };
  backlinks: { args: NoteOfBoard, reply: Array<Backlink> };
  searchNotes: { args: SearchNotes, reply: Array<WorkspaceHit> };
  openBoardFile: { args: OpenBoardFile, reply: FileOpening };
  starterRules: { args: OneBoard, reply: StarterRules };
};

export type Events = {
  board: BoardUpdate;
  boardHealth: BoardHealth;
  closeRequested: null;
};

export const ERROR_TYPES = ["workspaceNotFound", "boardNotFound", "noteNotFound", "duplicateNote", "notAPlainFile", "versionNotFound", "notRecorded", "noteOnBoard", "notInTrash", "fileExists", "sectionNotFound", "invalid", "busy", "locksUnsupported", "malformed", "io", "badCall", "boardCardStays", "noteIdTaken", "folderTaken", "historyTaken", "noBoardToOpen", "outsideBoardFiles", "conflictLeft"] as const;

export const TITLE_BAR = { height: 48, buttonsX: 18, buttonsY: 26, contentInset: 94 } as const;
