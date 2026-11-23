import type { NoteId } from "./NoteId";
import type { SectionId } from "./SectionId";
import type { Tag } from "./Tag";

export type Invalid = { "type": "emptySectionName" } | { "type": "moveIntoItself", path: string, } | { "type": "holdsSections", path: string, inner: Array<string>, } | { "type": "moveToRemoved", path: string, } | { "type": "sectionIdTaken", id: string, } | { "type": "unreadableSection" } | { "type": "sectionNameTaken", name: string, } | { "type": "malformedTag", tag: string, } | { "type": "hueOutOfRange" } | { "type": "emptyBoardName" } | { "type": "noSuchTag", tag: Tag, tags: Array<Tag>, } | { "type": "unusableKey", key: string, } | { "type": "position", note: NoteId, } | { "type": "repeatedCard", note: NoteId, } | { "type": "frame", section: SectionId, } | { "type": "repeatedSection", section: SectionId, } | { "type": "view" } | { "type": "canvasNotWritable", key: string, };
