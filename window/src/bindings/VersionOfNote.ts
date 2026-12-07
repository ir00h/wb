import type { BoardId } from "./BoardId";
import type { NoteId } from "./NoteId";

export type VersionOfNote = { board: BoardId, note: NoteId, v: string, };
