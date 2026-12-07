import type { BoardId } from "./BoardId";
import type { NoteId } from "./NoteId";

export type TwoVersions = { board: BoardId, note: NoteId, a: string, b: string, };
