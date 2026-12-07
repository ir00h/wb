import { ChevronDown, ChevronRight, Layers, PanelLeft, Search } from "lucide-react";
import type { DragEvent, PointerEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import { isShown } from "../domain/filter";
import { liveCards, membership } from "../domain/geometry";
import { byPlace, childSections } from "../domain/order";
import { stacksOf } from "../domain/stacks";
import type { TagColour } from "../domain/tags";
import { tagColours } from "../domain/tags";
import { cardLabel } from "../domain/text";
import type { Board } from "../domain/types";
import { outlineWidth } from "../domain/types";
import { resetOutlineWidth, setUi, toggleStack } from "../state/actions";
import { useApp } from "../state/store";
import type { Look } from "./colour";
import { lookOf } from "./colour";
import { keysOf, tipOf } from "./commands";
import { dragOutHandlers, endDrag, prepare, startSectionDrag } from "./dragOut";
import { HueDot } from "./HueDot";
import { Keys } from "./menu";
import { showItem } from "./navigate";
import { openPalette } from "./overlays";
import { dragHandler, useWindowWidth } from "./Panel";

type Row =
  | {
      type: "section";
      id: string;
      depth: number;
      name: string;
      hue: number;
      cards: number;
      folded: boolean;
    }
  | { type: "card"; id: string; depth: number; label: string; look: Look }
  | {
      type: "stack";
      key: string;
      top: string;
      depth: number;
      name: string;
      count: number;
      open: boolean;
    }
  | { type: "heading"; key: string; label: string };

function rows(
  board: Board,
  search: string,
  filter: readonly string[],
  colours: readonly TagColour[],
): Row[] {
  const members = membership(board);
  const query = search.trim().toLowerCase();
  const narrowed = !!query || filter.length > 0;
  const out: Row[] = [];
  const cardsOf = (section: string | null) =>
    liveCards(board)
      .filter(
        ([id, card]) => (members.ofCard[id] ?? null) === section && isShown(card, query, filter),
      )
      .sort(([, a], [, b]) => byPlace(a, b));
  const { ofCard } = stacksOf(board);
  const cardRow = (id: string, depth: number) => {
    const card = board.cards[id];
    if (!card) return;
    out.push({
      type: "card",
      id,
      depth,
      label: cardLabel(card),
      look: lookOf(card, colours),
    });
  };
  const cardRows = (section: string | null, depth: number) => {
    const listed = new Set<string>();
    for (const [id] of cardsOf(section)) {
      const stack = ofCard.get(id);
      if (!stack) cardRow(id, depth);
      else if (!listed.has(stack.key)) {
        const [top] = stack.cards;
        if (top === undefined) continue;
        listed.add(stack.key);
        const shown = stack.cards.filter((member) => {
          const card = board.cards[member];
          return card !== undefined && isShown(card, query, filter);
        });
        out.push({
          type: "stack",
          key: stack.key,
          top,
          depth,
          name: stack.name,
          count: stack.cards.length,
          open: stack.open || narrowed,
        });
        if (stack.open || narrowed) for (const member of shown) cardRow(member, depth + 1);
      }
    }
  };
  const walk = (id: string, depth: number) => {
    const section = board.sections[id];
    if (!section) return;
    const folded = !!board.ui.folded[id] && !narrowed;
    const at = out.length;
    out.push({
      type: "section",
      id,
      depth,
      name: section.name,
      hue: section.hue,
      cards: cardsOf(id).length,
      folded,
    });
    if (!folded) {
      for (const child of childrenOf(id)) walk(child, depth + 1);
      cardRows(id, depth + 1);
    }
    if (
      narrowed &&
      out.length === at + 1 &&
      !(query && !filter.length && section.name.toLowerCase().includes(query))
    )
      out.length = at;
  };
  const childrenOf = (parent: string | null) => childSections(board, members, parent);

  for (const id of childrenOf(null)) walk(id, 0);
  if (cardsOf(null).length) {
    out.push({ type: "heading", key: "loose", label: "Whiteboard" });
    cardRows(null, 0);
  }
  return out;
}

function sectionDragHandlers(id: string) {
  const notes = () => {
    const board = useApp.getState().board;
    if (!board) return [];
    const members = membership(board);
    return liveCards(board)
      .filter(([card]) => {
        for (let at = members.ofCard[card] ?? null; at; at = members.ofSection[at] ?? null)
          if (at === id) return true;
        return false;
      })
      .map(([card]) => card);
  };
  return {
    draggable: true,
    onPointerDown: (event: PointerEvent) => {
      if (event.button === 0) prepare(notes());
    },
    onDragStart: (event: DragEvent) => startSectionDrag(event, id, notes()),
    onDragEnd: endDrag,
  };
}

function useSettled<T>(value: T, quiet: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), quiet);
    return () => window.clearTimeout(timer);
  }, [value, quiet]);
  return settled;
}

export function Outline() {
  const name = useApp((state) => state.board?.name);
  const folded = useApp((state) => state.board?.ui.folded);
  const wantedWidth = useApp((state) => state.board?.ui.outlineWidth);
  const windowWidth = useWindowWidth();
  const cards = useSettled(
    useApp((state) => state.board?.cards),
    150,
  );
  const sections = useSettled(
    useApp((state) => state.board?.sections),
    150,
  );
  const openStacks = useApp((state) => state.board?.ui.openStacks);
  const board = useMemo(
    () => ({ cards, sections, ui: { folded, openStacks } }) as Board,
    [cards, sections, folded, openStacks],
  );
  const search = useApp((state) => state.search);
  const filter = useApp((state) => state.board?.ui.filter);
  const colours = useApp((state) => tagColours(state.config?.tags));
  const openItem = useApp((state) => state.open);
  const selected = useApp((state) => state.selected);
  const list = useMemo(
    () => rows(board, search, filter ?? [], colours),
    [board, search, filter, colours],
  );
  const cardCount = useMemo(() => liveCards(board).length, [board]);
  const show = showItem;

  const renderedRows = useMemo(() => {
    const isOpen = (type: "card" | "section", id: string) =>
      (openItem?.type === type && openItem.id === id) ||
      (type === "card" && !openItem && selected.length === 1 && selected[0] === id);
    return list.map((row) => {
      if (row.type === "heading")
        return (
          <div key={row.key} className={`outline-heading ${row.key}`}>
            {row.label}
          </div>
        );
      const indent = { paddingLeft: 10 + row.depth * 14 };
      if (row.type === "section")
        return (
          <div
            key={`s-${row.id}`}
            className={`outline-row section-row${isOpen("section", row.id) ? " current" : ""}`}
            style={indent}
            data-row-section={row.id}
            onClick={() => show({ type: "section", id: row.id })}
            {...sectionDragHandlers(row.id)}
          >
            <span
              className="row-toggle"
              onClick={(event) => {
                event.stopPropagation();
                setUi({ folded: { ...folded, [row.id]: !row.folded } });
              }}
            >
              {row.folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </span>
            <HueDot hue={row.hue} size={6} />
            <span className="row-label">{row.name}</span>
            <span className="row-count">{row.cards}</span>
          </div>
        );
      if (row.type === "stack")
        return (
          <div
            key={`k-${row.key}`}
            className="outline-row stack-row"
            style={indent}
            data-drop-stack={row.top}
            onClick={() => show({ type: "card", id: row.top })}
          >
            <span
              className="row-toggle"
              onClick={(event) => {
                event.stopPropagation();
                toggleStack(row.key);
              }}
            >
              {row.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
            <Layers size={12} className="row-kind" />
            <span className="row-label">{row.name}</span>
            <span className="row-count">{row.count}</span>
          </div>
        );
      return (
        <div
          key={`c-${row.id}`}
          className={`outline-row card-row ${row.look.className}${isOpen("card", row.id) ? " current" : ""}`}
          style={{ ...indent, ...row.look.style }}
          data-row-card={row.id}
          onClick={() => show({ type: "card", id: row.id })}
          {...dragOutHandlers(() => [row.id])}
        >
          <span className="row-toggle" />
          <span className="row-kind" />
          <span className="row-label">{row.label}</span>
        </div>
      );
    });
  }, [list, folded, openItem, selected]);

  return (
    <nav
      className="outline"
      style={{ ["--outline-width" as string]: `${outlineWidth(wantedWidth, windowWidth)}px` }}
    >
      <div
        className="outline-resizer"
        title="Drag to resize, double-click to reset"
        onPointerDown={dragHandler((x) =>
          setUi({ outlineWidth: outlineWidth(x, window.innerWidth) }),
        )}
        onDoubleClick={resetOutlineWidth}
      />
      <div className="outline-header" data-tauri-drag-region>
        <strong>{name}</strong>
        <span>{cardCount} cards</span>
        <button
          type="button"
          className="icon-button tip-left"
          data-tip={tipOf("Hide the outline", "outline")}
          onClick={() => setUi({ outlineOpen: false })}
        >
          <PanelLeft size={16} />
        </button>
      </div>
      <div className="outline-search-row">
        <button
          type="button"
          className="outline-search"
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+K"
          onClick={(event) => openPalette(null, event.currentTarget)}
        >
          <Search size={15} />
          <span>Search</span>
          <Keys keys={keysOf("palette")} />
        </button>
      </div>
      <div className="outline-rows">{renderedRows}</div>
    </nav>
  );
}
