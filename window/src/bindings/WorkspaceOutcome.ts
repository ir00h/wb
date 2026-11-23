import type { BoardId } from "./BoardId";
import type { BoardInfo } from "./BoardInfo";
import type { NoteCard } from "./NoteCard";

export type WorkspaceOutcome = { "type": "boardAdded", board: BoardInfo, card: NoteCard | null, } | { "type": "boardCopied", board: BoardInfo, } | { "type": "boardRemoved", board: BoardId, trashed: string, } | { "type": "boardRestored", board: BoardInfo, } | { "type": "noteMoved", note: NoteCard, board: BoardId, attachments: boolean, } | { "type": "conflict", current: NoteCard, };
