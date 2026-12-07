import type { BoardId } from "./BoardId";
import type { NoteId } from "./NoteId";

export type MergeVersions = { board: BoardId, note: NoteId, a: string, b: string, text: string, };
