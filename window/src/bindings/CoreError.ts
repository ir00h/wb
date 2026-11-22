import type { BoardId } from "./BoardId";
import type { Invalid } from "./Invalid";
import type { NoteId } from "./NoteId";
import type { SectionRef } from "./SectionRef";

export type CoreError = { "type": "workspaceNotFound", path: string, } | { "type": "boardNotFound", board: BoardId, } | { "type": "noteNotFound", note: NoteId, } | { "type": "duplicateNote", note: NoteId, files: Array<string>, } | { "type": "notAPlainFile", path: string, } | { "type": "versionNotFound", note: NoteId, version: string, } | { "type": "notRecorded", note: NoteId, cause: string, } | { "type": "noteOnBoard", note: NoteId, } | { "type": "notInTrash", note: NoteId, } | { "type": "fileExists", path: string, } | { "type": "sectionNotFound", section: SectionRef, } | { "type": "invalid", problem: Invalid, } | { "type": "busy", what: string, waitedMs: number, } | { "type": "locksUnsupported", path: string, } | { "type": "malformed", path: string, message: string, } | { "type": "io", path: string, message: string, } | { "type": "badCall", call: string, message: string, } | { "type": "noBoardToOpen" };
