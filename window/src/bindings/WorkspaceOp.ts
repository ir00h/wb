import type { BoardId } from "./BoardId";
import type { NoteId } from "./NoteId";
import type { SectionRef } from "./SectionRef";

export type WorkspaceOp = { "type": "addBoard", name: string, parent: BoardId | null, cardSection: SectionRef | null, } | { "type": "copyBoard", board: BoardId, } | { "type": "removeBoard", board: BoardId, card: NoteId | null, } | { "type": "restoreBoard", board: BoardId, trashed: string, card: NoteId | null, };
