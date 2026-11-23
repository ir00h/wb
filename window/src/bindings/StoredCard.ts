import type { NoteId } from "./NoteId";
import type { StoredIn } from "./StoredIn";

export type StoredCard = { note: NoteId, x: number, y: number, section: StoredIn, };
