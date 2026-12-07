import type { BoardId } from "./BoardId";
import type { NoteCopy } from "./NoteCopy";

export type CopyNotes = { board: BoardId, to: BoardId, copies: Array<NoteCopy>, };
