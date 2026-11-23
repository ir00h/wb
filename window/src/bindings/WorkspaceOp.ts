import type { BoardId } from "./BoardId";
import type { Change } from "./Change";
import type { NoteId } from "./NoteId";
import type { Place } from "./Place";
import type { SectionRef } from "./SectionRef";

export type WorkspaceOp = { "type": "addBoard", name: string, parent: BoardId | null, cardSection: SectionRef | null, } | { "type": "copyBoard", board: BoardId, } | { "type": "removeBoard", board: BoardId, card: NoteId | null, } | { "type": "restoreBoard", board: BoardId, trashed: string, card: NoteId | null, } | { "type": "moveNote", note: NoteId, from: BoardId, to: BoardId, place: Change<Place>, } | { "type": "copyNote", note: NoteId, from: BoardId, to: BoardId, place: Place, };
