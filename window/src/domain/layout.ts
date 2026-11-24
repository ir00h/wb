import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { CardPosition } from "../bindings/CardPosition";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { SectionNode } from "../bindings/SectionNode";
import type { SectionPosition } from "../bindings/SectionPosition";
import { enclosing, type Rect } from "./geometry";

export type FramePlacement = {
  readonly section: SectionNode;
  readonly depth: number;
  readonly rect: Rect;
};

export type CardPlacement = {
  readonly note: NoteId;
  readonly section: SectionId | null;
  readonly rect: Rect;
  readonly stored: { readonly x: number; readonly y: number } | null;
};

export type Given = {
  readonly cards: readonly CardPosition[];
  readonly sections: readonly SectionPosition[];
};

export type Layout = {
  readonly frames: readonly FramePlacement[];
  readonly cards: readonly CardPlacement[];
  readonly settled: boolean;
  readonly given: Given;
};

export type Heights = ReadonlyMap<NoteId, number>;

export type LayoutEngine = {
  readonly arrange: (board: BoardSnapshot, heights: Heights, held: ReadonlySet<NoteId>) => Layout;
  readonly sectionUnder: (frames: readonly FramePlacement[], card: Rect) => SectionId | null;
};

export const NOTHING_HELD: ReadonlySet<NoteId> = new Set();

export function boundsOf(placed: Layout): Rect | null {
  return enclosing([
    ...placed.frames.map((frame) => frame.rect),
    ...placed.cards.map((card) => card.rect),
  ]);
}
