import type { NoteId } from "./NoteId";
import type { Point } from "./Point";

export type CardPosition = { note: NoteId, from: Point | null, to: Point | null, };
