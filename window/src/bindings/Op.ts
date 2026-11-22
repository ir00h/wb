import type { Change } from "./Change";
import type { KeysEdit } from "./KeysEdit";
import type { NoteDraft } from "./NoteDraft";
import type { NoteEdit } from "./NoteEdit";
import type { NoteId } from "./NoteId";
import type { SectionRef } from "./SectionRef";

export type Op = { "type": "addSection", name: string, parent: SectionRef | null, note: string, hue: number | null, } | { "type": "addNote", draft: NoteDraft, } | { "type": "editNote", note: NoteId, edit: NoteEdit, } | { "type": "setKeys", note: NoteId, keys: KeysEdit, } | { "type": "setHead", note: NoteId, head: Change<string>, };
