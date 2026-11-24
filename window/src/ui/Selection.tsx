import { type CSSProperties, memo, useMemo } from "react";
import type { NoteId } from "../bindings/NoteId";
import type { Rect } from "../domain/geometry";
import { draggedBy } from "../domain/interaction";
import type { CardPlacement } from "../domain/layout";
import { isSelected, selectedIn } from "../domain/selection";
import { input, useWindow } from "../state/store";

const BAR_SHOWN_FROM = 2;

export function SelectionBox() {
  const rect = useWindow((state) =>
    state.input.interaction.kind === "marquee" ? state.input.interaction.rect : null,
  );
  if (rect === null) {
    return null;
  }
  return (
    <div
      className="selection-box"
      data-selection-box
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    />
  );
}

export function SelectionRings({ cards }: { readonly cards: readonly CardPlacement[] }) {
  const selection = useWindow((state) => state.input.selection);
  const editing = useWindow((state) =>
    state.input.interaction.kind === "editing" ? state.input.interaction.note : null,
  );
  return cards
    .filter((card) => card.note === editing || isSelected(selection, card.note))
    .map(({ note, rect }) => <Ring key={note} note={note} rect={rect} />);
}

const Ring = memo(function Ring({ note, rect }: { readonly note: NoteId; readonly rect: Rect }) {
  const offset = useWindow((state) => draggedBy(state.input.interaction, note));
  const place: CSSProperties = {
    ["--x" as string]: rect.x + (offset?.x ?? 0),
    ["--y" as string]: rect.y + (offset?.y ?? 0),
    ["--width" as string]: rect.width,
    ["--height" as string]: rect.height,
  };
  return <div className="selection-ring" data-ring={note} style={place} />;
});

function ClearIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

export function SelectionBar({ notes }: { readonly notes: readonly NoteId[] }) {
  const selection = useWindow((state) => state.input.selection);
  const count = useMemo(() => selectedIn(selection, notes).length, [selection, notes]);
  if (count < BAR_SHOWN_FROM) {
    return null;
  }
  return (
    <div className="canvas-tools selection-bar" role="toolbar" aria-label="Selected cards">
      <span className="selection-count" data-selection-count>
        {count} cards selected
      </span>
      <button
        type="button"
        className="icon-button"
        aria-label="Clear the selection"
        data-clear-selection
        onClick={() => input({ type: "deselected" })}
      >
        <ClearIcon />
      </button>
    </div>
  );
}
