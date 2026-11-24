import { type CSSProperties, memo, useCallback, useRef } from "react";
import type { NoteCard } from "../bindings/NoteCard";
import type { NoteId } from "../bindings/NoteId";
import type { TagHue } from "../bindings/TagHue";
import { cardLook } from "../domain/look";
import { isSelected } from "../domain/selection";
import { measured, useWindow } from "../state/store";
import { CardEditor } from "./CardEditor";
import { Markdown } from "./Markdown";

type Props = {
  readonly card: NoteCard;
  readonly hues: readonly TagHue[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly dragging: boolean;
};

const cardOf = new Map<Element, NoteId>();
let cardSizes: ResizeObserver | null = null;

function startMeasuring(element: HTMLDivElement, note: NoteId): void {
  cardSizes ??= new ResizeObserver((entries) =>
    measured(
      entries.flatMap((entry) => {
        const measuredNote = cardOf.get(entry.target);
        return measuredNote === undefined || !(entry.target instanceof HTMLElement)
          ? []
          : [[measuredNote, entry.target.offsetHeight] as const];
      }),
    ),
  );
  cardOf.set(element, note);
  cardSizes.observe(element);
}

function stopMeasuring(element: HTMLDivElement): void {
  cardOf.delete(element);
  cardSizes?.unobserve(element);
}

export const CardView = memo(function CardView({ card, hues, x, y, width, dragging }: Props) {
  const editing = useWindow(
    (state) =>
      state.input.interaction.kind === "editing" && state.input.interaction.note === card.id,
  );
  const selected = useWindow((state) => isSelected(state.input.selection, card.id));
  const watched = useRef<HTMLDivElement | null>(null);
  const measure = useCallback(
    (element: HTMLDivElement | null) => {
      if (watched.current !== null) {
        stopMeasuring(watched.current);
      }
      watched.current = element;
      if (element !== null) {
        startMeasuring(element, card.id);
      }
    },
    [card.id],
  );
  const look = cardLook(card, hues);
  const style: CSSProperties = {
    left: x,
    top: y,
    width,
    ...(look.kind === "tinted" ? { ["--hue" as string]: look.hue } : {}),
  };
  const classes = [
    "card",
    look.kind === "tinted" ? "tinted" : "",
    selected ? "selected" : "",
    editing ? "editing" : "",
    dragging ? "dragging" : "",
  ]
    .filter((name) => name !== "")
    .join(" ");
  return (
    <div ref={measure} className={classes} data-card={card.id} style={style}>
      {card.tags.length > 0 && (
        <div className="card-tag">
          <span className="card-tags">
            {card.tags.map((tag) => (
              <b
                key={tag}
                className={look.kind === "tinted" && look.tag === tag ? "coloured" : undefined}
              >
                {tag}
              </b>
            ))}
          </span>
        </div>
      )}
      {card.title !== "" && <div className="card-title">{card.title}</div>}
      {editing ? <CardEditor note={card.id} /> : card.body !== "" && <Markdown text={card.body} />}
    </div>
  );
});
