import { memo, useMemo, useRef } from "react";
import type { BoardSnapshot } from "../../bindings/BoardSnapshot";
import type { NoteCard } from "../../bindings/NoteCard";
import type { TagHue } from "../../bindings/TagHue";
import type { Rect } from "../../domain/geometry";
import { draggedBy } from "../../domain/interaction";
import { boundsOf, type CardPlacement, type Layout, NOTHING_HELD } from "../../domain/layout";
import { layoutEngine } from "../../domain/layoutEngine";
import { shownBoard, useWindow } from "../../state/store";
import { CardView } from "../CardView";
import { SectionFrame } from "./SectionFrame";
import "./arrangement.css";

export type Arranged = {
  readonly shown: BoardSnapshot;
  readonly placed: Layout;
  readonly bounds: Rect | null;
};

export function useArrangement(snapshot: BoardSnapshot): Arranged {
  const heights = useWindow((state) => state.heights);
  const sessions = useWindow((state) => state.sessions);
  const placing = useWindow((state) => state.placing);
  const moving = useWindow((state) => state.input.interaction.kind === "draggingCards");
  const shown = useMemo(
    () => shownBoard(snapshot, sessions, placing),
    [snapshot, sessions, placing],
  );
  const lastDrawn = useRef<Layout | null>(null);
  const placed = useMemo(
    () =>
      moving && lastDrawn.current !== null
        ? lastDrawn.current
        : layoutEngine.arrange(shown, heights, NOTHING_HELD),
    [shown, heights, moving],
  );
  lastDrawn.current = placed;
  const bounds = useMemo(() => boundsOf(placed), [placed]);
  return { shown, placed, bounds };
}

type PlacedCardProps = {
  readonly card: NoteCard;
  readonly placement: CardPlacement;
  readonly hues: readonly TagHue[];
};

const PlacedCard = memo(function PlacedCard({ card, placement, hues }: PlacedCardProps) {
  const offset = useWindow((state) => draggedBy(state.input.interaction, card.id));
  return (
    <CardView
      card={card}
      hues={hues}
      x={placement.rect.x + (offset?.x ?? 0)}
      y={placement.rect.y + (offset?.y ?? 0)}
      width={placement.rect.width}
      dragging={offset !== null}
    />
  );
});

type Props = {
  readonly placed: Layout;
  readonly notes: readonly NoteCard[];
  readonly hues: readonly TagHue[];
};

export function Arrangement({ placed, notes, hues }: Props) {
  const cards = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  return (
    <>
      {placed.frames.map((frame) => (
        <SectionFrame key={frame.section.id} frame={frame} />
      ))}
      {placed.cards.map((placement) => {
        const card = cards.get(placement.note);
        return card === undefined ? null : (
          <PlacedCard key={card.id} card={card} placement={placement} hues={hues} />
        );
      })}
    </>
  );
}
