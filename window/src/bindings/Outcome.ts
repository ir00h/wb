import type { BoardState } from "./BoardState";
import type { Canvas } from "./Canvas";
import type { MovedNote } from "./MovedNote";
import type { NoteCard } from "./NoteCard";
import type { SectionId } from "./SectionId";
import type { SectionNode } from "./SectionNode";

export type Outcome = { "type": "applied", note: NoteCard, } | { "type": "conflict", current: NoteCard, } | { "type": "sectionAdded", section: SectionNode, } | { "type": "placed", canvas: Canvas, } | { "type": "placeConflict", current: Canvas, } | { "type": "sectionsChanged", sections: Array<SectionNode>, removed: Array<SectionId>, moved: Array<MovedNote>, } | { "type": "sectionConflict", sections: Array<SectionNode>, } | { "type": "boardChanged", state: BoardState, } | { "type": "boardConflict", state: BoardState, };
