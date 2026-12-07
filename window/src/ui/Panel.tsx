import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  ClockArrowLeft,
  Code,
  LayoutDashboard,
  ListFilter,
  Maximize2,
  Minimize2,
  Trash2,
  X,
} from "lucide-react";
import type { ClipboardEvent, DragEvent, PointerEvent } from "react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { parentSection, sectionOfCard, sectionPath } from "../domain/geometry";
import { backlinkIds } from "../domain/links";
import type { Backlink } from "../domain/outside";
import { addTags, suggestedTags, tagColour, tagColours } from "../domain/tags";
import { cardLabel } from "../domain/text";
import type { Board, Ui } from "../domain/types";
import { outlineWidth } from "../domain/types";
import {
  colourTag,
  open,
  openBoardCard,
  picturesIn,
  setFullScreen,
  setPreview,
  setTags,
  setUi,
  storePicture,
  toggleFilterTag,
  updateCard,
} from "../state/actions";
import { backlinksFromOtherBoards } from "../state/links";
import { openNeighbour } from "../state/order";
import type { OpenItem } from "../state/store";
import { useApp } from "../state/store";
import { toggleVersions, versionsShown } from "../state/versions";
import { BoardSettings } from "./BoardSettings";
import { hueStyle } from "./colour";
import { tipOf } from "./commands";
import { DragOutGrip } from "./DragOutGrip";
import { HuePicker } from "./HuePicker";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./menu";
import { NoteFields } from "./NoteFields";
import { backToPreviousNote, followLink, stepNote } from "./navigate";
import { SectionSettings } from "./SectionSettings";
import { TagName } from "./TagFilter";
import { SaveStatus } from "./Toolbar";
import { Versions } from "./Versions";

export function dragHandler(onDrag: (clientX: number) => void) {
  return (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (moved: globalThis.PointerEvent) => onDrag(moved.clientX);
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
  };
}

function NoteEditor({ id, full }: { id: string; full: boolean }) {
  const card = useApp((state) => state.board?.cards[id]);
  const preview = useApp((state) => state.preview);
  const where = useApp((state) => (full ? whereIs(state.board, { type: "card", id }) : ""));

  async function insertPictures(files: File[], field: HTMLTextAreaElement | null) {
    const cursor =
      field?.dataset.start === undefined
        ? null
        : Number(field.dataset.start) + field.selectionStart;
    for (const file of files) {
      const line = await storePicture(file);
      const text = useApp.getState().board?.cards[id]?.body;
      if (text === undefined) return;
      const at = Math.min(cursor ?? text.length, text.length);
      const [before, after] = [text.slice(0, at), text.slice(at)];
      updateCard(id, {
        body: `${before}${before && !before.endsWith("\n") ? "\n" : ""}${line}${after.startsWith("\n") ? "" : "\n"}${after}`,
      });
    }
  }
  const focusedField = (note: HTMLElement) =>
    document.activeElement instanceof HTMLTextAreaElement && note.contains(document.activeElement)
      ? document.activeElement
      : null;
  const onPaste = (event: ClipboardEvent) => {
    const pictures = picturesIn(event.clipboardData.files);
    if (!pictures.length || event.defaultPrevented) return;
    event.preventDefault();
    void insertPictures(pictures, focusedField(event.currentTarget as HTMLElement));
  };
  const onDrop = (event: DragEvent) => {
    const pictures = picturesIn(event.dataTransfer.files);
    if (!pictures.length || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    void insertPictures(pictures, focusedField(event.currentTarget as HTMLElement));
  };

  return (
    <div
      className={`note${full ? " full" : ""}`}
      onPaste={onPaste}
      onDrop={onDrop}
      onDragOver={(event) => event.preventDefault()}
    >
      <NoteFields
        key={id}
        id={id}
        variant={full ? "full" : "panel"}
        source={!preview}
        {...(full ? { onLeave: () => setFullScreen(false) } : {})}
        between={
          full && (
            <div className="note-meta">
              <DragOutGrip ids={() => [id]} className="panel-grip" />
              <TagEditor id={id} />
              <span className="note-where">{where}</span>
            </div>
          )
        }
      />
      <Backlinks id={id} />
      {card?.source && <footer>{card.source}</footer>}
    </div>
  );
}

function TagMenu({
  tag,
  anchor,
  onClose,
  onRemove,
}: {
  tag: string;
  anchor: HTMLElement;
  onClose: () => void;
  onRemove?: () => void;
}) {
  const colour = useApp((state) => tagColour(tagColours(state.config?.tags), tag));
  const filtering = useApp((state) => state.board?.ui.filter.includes(tag));
  return (
    <Menu
      anchor={anchor.getBoundingClientRect()}
      inside={[{ current: anchor }]}
      returnTo={anchor}
      label={`Tag ${tag}`}
      className="tag-colour"
      onClose={onClose}
    >
      <MenuItem
        className="filter-by-tag"
        icon={<ListFilter size={15} />}
        label={filtering ? `Stop filtering by “${tag}”` : `Show only cards tagged “${tag}”`}
        keys="⌥Click"
        onSelect={() => {
          toggleFilterTag(tag);
          onClose();
        }}
      />
      {onRemove && (
        <MenuItem
          icon={<Trash2 size={15} />}
          label="Remove from this card"
          onSelect={() => {
            onRemove();
            onClose();
          }}
        />
      )}
      <MenuSeparator />
      <MenuLabel>Colour of “{tag}” on this board</MenuLabel>
      <HuePicker
        label={`Colour of ${tag}`}
        {...(colour ? { value: colour.hue ?? null } : {})}
        grey
        onPick={(hue) => colourTag(tag, hue === undefined ? {} : { hue })}
        onClear={() => colourTag(tag, null)}
      />
    </Menu>
  );
}

function TagEditor({ id }: { id: string }) {
  const tags = useApp((state) => state.board?.cards[id]?.tags) ?? [];
  const colours = useApp((state) => tagColours(state.config?.tags));
  const [typed, setTyped] = useState("");
  const [picking, setPicking] = useState<{ tag: string; anchor: HTMLElement } | null>(null);
  const placeholder = tags.length ? "+ Tag" : "+ Add tag";
  const commit = (text = typed) => {
    if (text.trim()) setTags(id, addTags(tags, text));
    setTyped("");
  };

  return (
    <span className="tag-editor">
      {tags.map((tag) => {
        const hue = tagColour(colours, tag)?.hue;
        return (
          <span
            key={tag}
            className={`tag${hue === undefined ? "" : " coloured tinted"}`}
            style={hue === undefined ? undefined : hueStyle(hue)}
          >
            <button
              type="button"
              className="tag-name"
              title={`Filter by ${tag}, or pick its colour on this board`}
              aria-haspopup="menu"
              aria-expanded={picking?.tag === tag}
              onClick={(event) =>
                setPicking(picking?.tag === tag ? null : { tag, anchor: event.currentTarget })
              }
            >
              {hue !== undefined && <i className="tag-dot" aria-hidden />}
              <TagName tag={tag} />
            </button>
            <button
              type="button"
              className="tag-remove"
              aria-label={`Remove the tag ${tag}`}
              title={`Remove the tag ${tag}`}
              onClick={() =>
                setTags(
                  id,
                  tags.filter((other) => other !== tag),
                )
              }
            >
              ×
            </button>
          </span>
        );
      })}
      <span className="tag-input" data-value={typed || placeholder}>
        <input
          list="coloured-tags"
          value={typed}
          aria-label="Add a tag"
          placeholder={placeholder}
          size={1}
          onChange={(event) =>
            event.target.value.endsWith(",")
              ? commit(event.target.value)
              : setTyped(event.target.value)
          }
          onBlur={() => commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            else if (event.key === "Escape") setTyped("");
            else if (event.key === "Backspace" && !typed && tags.length)
              setTags(id, tags.slice(0, -1));
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
      </span>
      <datalist id="coloured-tags">
        {suggestedTags(colours, tags).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {picking && (
        <TagMenu
          key={picking.tag}
          tag={picking.tag}
          anchor={picking.anchor}
          onClose={() => setPicking(null)}
          onRemove={() =>
            setTags(
              id,
              tags.filter((other) => other !== picking.tag),
            )
          }
        />
      )}
    </span>
  );
}

function LocalBacklink({ id }: { id: string }) {
  const title = useApp((state) =>
    state.board?.cards[id] ? cardLabel(state.board?.cards[id]) : "",
  );
  const where = useApp((state) => whereIs(state.board, { type: "card", id }));
  return (
    <button type="button" className="backlink" onClick={() => void followLink(null, id)}>
      <span className="backlink-title">{title}</span>
      <span className="backlink-where">{where}</span>
    </button>
  );
}

function Backlinks({ id }: { id: string }) {
  const boardId = useApp((state) => state.boardId);
  const here = useApp(
    useShallow((state) =>
      state.board && state.boardId !== null ? backlinkIds(state.board, state.boardId, id) : [],
    ),
  );
  const boards = useApp((state) => state.boards);
  const [elsewhere, setElsewhere] = useState<Backlink[]>([]);
  useEffect(() => {
    if (boardId === null) return;
    let current = true;
    setElsewhere([]);
    void backlinksFromOtherBoards(boardId, id).then((found) => current && setElsewhere(found));
    return () => {
      current = false;
    };
  }, [boardId, id]);
  if (!here.length && !elsewhere.length) return null;
  const boardName = (board: string) => boards.find((other) => other.id === board)?.name ?? board;
  return (
    <section className="backlinks">
      <h5>Linked from</h5>
      {here.map((other) => (
        <LocalBacklink key={other} id={other} />
      ))}
      {elsewhere.map((link) => (
        <button
          key={`${link.board}#${link.id}`}
          type="button"
          className="backlink"
          onClick={() => void followLink(link.board, link.id)}
        >
          <span className="backlink-title">{link.title}</span>
          <span className="backlink-where">
            {[
              boardName(link.board),
              ...(link.section ? [link.section.replace(/ \/ /g, " › ")] : []),
            ].join(" › ")}
          </span>
        </button>
      ))}
    </section>
  );
}

function whereIs(board: Board | null, item: OpenItem): string {
  if (!board) return "";
  if (item.type === "settings") return "Board settings";
  if (item.type === "card")
    return board.cards[item.id]
      ? sectionPath(board.sections, sectionOfCard(board, item.id)).join(" › ") || "Whiteboard"
      : "";
  return board.sections[item.id]
    ? ["Section", sectionPath(board.sections, parentSection(board.sections, item.id)).join(" › ")]
        .filter(Boolean)
        .join(" in ")
    : "";
}

const MAX_SHARE = 0.6;
const CANVAS_ROOM = 300;

function shownWidth(
  wanted: number,
  outlineOpen = useApp.getState().board?.ui.outlineOpen ?? false,
): number {
  const room =
    window.innerWidth -
    (outlineOpen ? outlineWidth(useApp.getState().board?.ui.outlineWidth, window.innerWidth) : 0) -
    CANVAS_ROOM;
  return Math.round(Math.max(340, Math.min(wanted, window.innerWidth * MAX_SHARE, room)));
}

export function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

export function Panel() {
  const item = useApp((state) => state.open);
  const ui = useApp((state) => state.board?.ui);
  const there = useApp((state) => {
    const item = state.open;
    if (!item || !state.board) return false;
    if (item.type === "card") return !!state.board.cards[item.id];
    if (item.type === "section") return !!state.board.sections[item.id];
    return true;
  });
  return item && ui && there ? <OpenPanel item={item} ui={ui} /> : null;
}

function OpenPanel({ item, ui }: { item: OpenItem; ui: Ui }) {
  const preview = useApp((state) => state.preview);
  const { panelWidth, outlineOpen } = ui;
  useWindowWidth();
  const width = shownWidth(panelWidth, outlineOpen);
  const cardId = item.type === "card" ? item.id : "";
  const card = useApp((state) => (cardId ? state.board?.cards[cardId] : undefined));
  const where = useApp((state) => whereIs(state.board, item));
  const full = useApp((state) => state.fullScreen) && !!card;
  const canGoBack = useApp((state) => state.noteTrail.length > 0);
  const hasPrevious = useApp((state) => openNeighbour(state, -1) !== null);
  const hasNext = useApp((state) => openNeighbour(state, 1) !== null);
  const readingVersions = useApp((state) => !!versionsShown(state));

  return (
    <aside
      className={`panel${item.type === "settings" ? " settings" : ""}${full ? " full-screen" : ""}`}
      style={full ? undefined : { width }}
    >
      {!full && (
        <div
          className="panel-resizer"
          title="Drag to resize"
          onPointerDown={dragHandler((x) =>
            setUi({ panelWidth: shownWidth(window.innerWidth - x) }),
          )}
        />
      )}
      <header className="panel-header" data-tauri-drag-region>
        {full && canGoBack && (
          <button
            type="button"
            className="icon-button tip-left"
            data-tip="Back to the note before"
            onClick={() => void backToPreviousNote()}
          >
            <ArrowLeft size={16} />
          </button>
        )}
        {card && !full && <DragOutGrip ids={() => [cardId]} className="panel-grip" />}
        {card && !full && <TagEditor id={cardId} />}
        <span className="panel-where" data-tauri-drag-region>
          {full ? "" : where}
        </span>
        <SaveStatus />
        {card && (
          <>
            <button
              type="button"
              className="icon-button note-step"
              data-tip={tipOf("Previous note", "previous-note")}
              aria-label="Previous note"
              disabled={!hasPrevious}
              onClick={() => stepNote(-1)}
            >
              <ChevronUp size={16} />
            </button>
            <button
              type="button"
              className="icon-button note-step"
              data-tip={tipOf("Next note", "next-note")}
              aria-label="Next note"
              disabled={!hasNext}
              onClick={() => stepNote(1)}
            >
              <ChevronDown size={16} />
            </button>
          </>
        )}
        {card && (
          <button
            type="button"
            className={`icon-button versions-toggle${readingVersions ? " active" : ""}`}
            data-tip={tipOf(
              readingVersions ? "Back to the note" : "Versions of this note",
              "versions",
            )}
            aria-label="Versions"
            aria-pressed={readingVersions}
            onClick={toggleVersions}
          >
            <ClockArrowLeft size={16} />
          </button>
        )}
        {card && !readingVersions && (
          <button
            type="button"
            className={`icon-button${preview ? "" : " active"}`}
            data-tip={preview ? "Show the Markdown source" : "Back to the written note"}
            aria-pressed={!preview}
            onClick={() => setPreview(!preview)}
          >
            <Code size={16} />
            <span className="sr-only">Source</span>
          </button>
        )}
        {card && !full && (
          <button
            type="button"
            className={`icon-button${card.kind === "board" ? " primary" : ""}`}
            data-tip={card.kind === "board" ? "Open this whiteboard" : "Turn into a whiteboard"}
            aria-label={card.kind === "board" ? "Open this whiteboard" : "Turn into a whiteboard"}
            onClick={() =>
              card.kind === "board"
                ? void openBoardCard(cardId)
                : updateCard(cardId, { kind: "board" })
            }
          >
            {card.kind === "board" ? <ArrowUpRight size={16} /> : <LayoutDashboard size={16} />}
          </button>
        )}
        {card && (
          <button
            type="button"
            className={`icon-button tip-right full-screen-toggle${full ? " active" : ""}`}
            data-tip={tipOf(full ? "Back to the panel" : "Full screen", "full-screen")}
            onClick={() => setFullScreen(!full)}
          >
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        )}
        <button
          type="button"
          className="icon-button tip-right"
          data-tip={tipOf("Close", "escape")}
          onClick={() => open(null)}
        >
          <X size={16} />
        </button>
      </header>
      <div className="panel-body">
        {item.type === "card" &&
          (readingVersions ? (
            <Versions key={item.id} id={item.id} full={full} />
          ) : (
            <NoteEditor key={item.id} id={item.id} full={full} />
          ))}
        {item.type === "section" && <SectionSettings key={item.id} id={item.id} />}
        {item.type === "settings" && <BoardSettings />}
      </div>
    </aside>
  );
}
