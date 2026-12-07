import { Layers } from "lucide-react";
import type { CSSProperties } from "react";
import { memo, useEffect, useRef } from "react";
import { isShown } from "../domain/filter";
import { CARD_WIDTH, NOTE_HEIGHT } from "../domain/geometry";
import { tagColours } from "../domain/tags";
import { hasImage } from "../domain/text";
import { deleteCards, openBoardCard, toggleStack } from "../state/actions";
import { reportHeight } from "../state/heights";
import { viewOfCard } from "../state/sectionOf";
import { stackIndex } from "../state/stacks";
import { hueOfBoard, useApp } from "../state/store";
import { lookOf } from "./colour";
import { DragOutGrip } from "./DragOutGrip";
import { draggedFromCard } from "./dragOut";
import { Markdown } from "./Markdown";
import { NoteFields } from "./NoteFields";
import { TagName } from "./TagFilter";

export const CardView = memo(function CardView({ id }: { id: string }) {
  const card = useApp((state) => state.board?.cards[id]);
  const selected = useApp((state) => state.selected.includes(id));
  const editing = useApp((state) => state.editing === id);
  const dimmed = useApp((state) => {
    const shown = state.board?.cards[id];
    return !!shown && !isShown(shown, state.search.toLowerCase(), state.board?.ui.filter ?? []);
  });
  const colours = useApp((state) => tagColours(state.config?.tags));
  const opensHue = useApp((state) => {
    const shown = state.board?.cards[id];
    return shown?.kind === "board" && shown.board && state.boardId
      ? hueOfBoard(state, `${state.boardId}/${shown.board}`)
      : undefined;
  });
  const view = useApp((state) => viewOfCard(state, id));
  const piled = useApp((state) => {
    const stack = state.board ? stackIndex(state.board).ofCard.get(id) : undefined;
    if (!stack) return "";
    const top = stack.cards[0] === id;
    if (!top && !stack.open) return "under";
    return [
      top ? "top" : "in",
      stack.open ? "open" : "closed",
      stack.key,
      top ? stack.name : stack.cards[0],
      stack.cards.length,
    ].join("|");
  });
  const element = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const observer = new ResizeObserver(() => reportHeight(id, node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [id]);

  if (!card || card.deleted || piled === "under") return null;
  const [role, openness, stackKey, stackName, count] = piled ? piled.split("|") : [];
  const untitled = !card.title;
  const look = lookOf(card, colours, opensHue);
  const classes = [
    "card",
    look.className,
    card.kind && `is-${card.kind}`,
    selected && "selected",
    dimmed && "dimmed",
    hasImage(card.body) && "has-picture",
    editing && "editing",
    untitled && "untitled",
    !editing && view !== "cards" && `view-${view}`,
    role && `stacked stack-${role} stack-${openness}`,
  ]
    .filter(Boolean)
    .join(" ");
  const labels = [
    ...new Set([
      ...(card.kind === "board" || card.kind === "rules" ? [card.kind] : []),
      ...card.tags,
    ]),
  ];

  return (
    <div
      ref={element}
      className={classes}
      data-card={id}
      data-drop-stack={role ? (role === "top" ? id : stackName) : undefined}
      style={{
        left: card.x,
        top: card.y,
        width: card.w ?? CARD_WIDTH,
        ...(editing && ({ "--note-height": `${NOTE_HEIGHT}px` } as CSSProperties)),
        ...look.style,
      }}
    >
      {!editing && <DragOutGrip ids={() => draggedFromCard(id)} className="card-grip" />}
      {role === "top" && (
        <button
          type="button"
          className="stack-badge"
          data-no-drag
          title={openness === "open" ? "Close the stack into a pile" : "Open the stack"}
          onClick={() => stackKey !== undefined && toggleStack(stackKey)}
        >
          <Layers size={12} />
          <span className="stack-name">{stackName}</span>
          <span className="stack-count">{count}</span>
        </button>
      )}
      {selected && !editing && (
        <button
          type="button"
          className="card-delete"
          data-no-drag
          title="Delete"
          onClick={() => deleteCards([id])}
        >
          ×
        </button>
      )}
      {labels.length > 0 && (
        <div className="card-tag">
          <span className="card-tags">
            {labels.map((label) => (
              <b
                key={label}
                className={label === look.label ? "coloured" : undefined}
                data-tag={card.tags.includes(label) ? label : undefined}
                title={
                  card.tags.includes(label)
                    ? `⌥-click to show only cards tagged ${label}`
                    : undefined
                }
              >
                {card.tags.includes(label) ? <TagName tag={label} /> : label}
              </b>
            ))}
          </span>
        </div>
      )}

      {editing ? (
        <NoteFields id={id} variant="card" />
      ) : (
        <>
          {!untitled && <div className="card-title">{card.title}</div>}
          {card.body && <Markdown className="card-body" text={card.body} card={id} />}
        </>
      )}

      {card.kind === "board" && (
        <button
          type="button"
          className="card-open"
          data-no-drag
          onClick={() => void openBoardCard(id)}
        >
          Open whiteboard →
        </button>
      )}
      {card.source && <div className="card-source">{card.source}</div>}
      {card.kind === "image" && (
        <span className="card-resize" data-card-resize={id} title="Drag to resize" />
      )}
    </div>
  );
});
