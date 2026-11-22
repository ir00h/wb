import type { Change } from "./Change";
import type { KeysEdit } from "./KeysEdit";
import type { NoteDraft } from "./NoteDraft";
import type { NoteEdit } from "./NoteEdit";
import type { NoteId } from "./NoteId";
import type { Place } from "./Place";
import type { SectionRef } from "./SectionRef";

export type Op = { "type": "addSection", name: string, parent: SectionRef | null, note: string, hue: number | null, } | { "type": "addNote", draft: NoteDraft, } | { "type": "editNote", note: NoteId, edit: NoteEdit, } | { "type": "setKeys", note: NoteId, keys: KeysEdit, } | { "type": "moveNote", note: NoteId, place: Change<Place>, } | { "type": "removeNote", note: NoteId, } | { "type": "restoreNote", note: NoteId, } | { "type": "setHead", note: NoteId, head: Change<string>, };
