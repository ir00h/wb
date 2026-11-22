import type { Tag } from "./Tag";

export type Invalid = { "type": "emptySectionName" } | { "type": "sectionNameTaken", name: string, } | { "type": "malformedTag", tag: string, } | { "type": "hueOutOfRange" } | { "type": "emptyBoardName" } | { "type": "noSuchTag", tag: Tag, tags: Array<Tag>, } | { "type": "unusableKey", key: string, };
