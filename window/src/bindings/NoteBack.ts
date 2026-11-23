import type { NoteId } from "./NoteId";
import type { SectionId } from "./SectionId";

export type NoteBack = { note: NoteId, section: SectionId, from: SectionId | null, };
