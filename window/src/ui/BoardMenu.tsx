import { ChevronDown, Plus, Search, Settings2 } from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { boardTree, findBoards, initials } from "../domain/palette";
import type { BoardInfo } from "../domain/types";
import { parentBoard } from "../domain/types";
import { createBoard, open } from "../state/actions";
import { openBoard } from "../state/session";
import { hueOfBoard, useApp } from "../state/store";
import { addBoardInside } from "./adding";
import { HueDot } from "./HueDot";
import { Keys, Menu, MenuSeparator } from "./menu";
import { Tile } from "./Tile";

function Crumb({ id, onGo }: { id: string; onGo: (id: string) => void }) {
  const name = useApp(
    (state) =>
      state.boards.find((board) => board.id === id)?.name ?? id.slice(id.lastIndexOf("/") + 1),
  );
  const hue = useApp((state) => hueOfBoard(state, id));
  return (
    <span className="crumb">
      <button type="button" title={name} onClick={() => onGo(id)}>
        <HueDot hue={hue} halo />
        <span>{name}</span>
      </button>
      <span className="crumb-separator" aria-hidden>
        ›
      </span>
    </span>
  );
}

type Row = { board: BoardInfo; depth: number; path: string[] };

type Scope = "top" | "inside";

function NewBoard({
  onDone,
  scope,
  setScope,
}: {
  onDone: () => void;
  scope: Scope;
  setScope: (scope: Scope) => void;
}) {
  const here = useApp((state) => state.board?.name);
  const [name, setName] = useState("");
  const make = () => {
    const wanted = name.trim();
    if (!wanted) return;
    onDone();
    void (scope === "top" ? createBoard(wanted) : addBoardInside(wanted));
  };
  return (
    <div className="board-new-form">
      <input
        className="field"
        value={name}
        maxLength={80}
        placeholder="Name of the new board"
        aria-label="Name of the new board"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          make();
        }}
      />
      <div className="choice small" role="radiogroup" aria-label="Where the new board goes">
        <button
          type="button"
          role="radio"
          aria-checked={scope === "top"}
          className={scope === "top" ? "on" : undefined}
          onClick={() => setScope("top")}
        >
          Top level
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={scope === "inside"}
          className={scope === "inside" ? "on" : undefined}
          title={`A whiteboard card on ${here} opens it`}
          onClick={() => setScope("inside")}
        >
          <span>Inside “{here}”</span>
        </button>
      </div>
      <p className="board-new-hint">
        <Keys keys="Enter" /> creates it <Keys keys="Esc" /> goes back
      </p>
    </div>
  );
}

function BoardSwitcher({
  anchor,
  inside,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  inside: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const boards = useApp((state) => state.boards);
  const boardId = useApp((state) => state.boardId);
  const name = useApp((state) => state.board?.name);
  const hue = useApp((state) =>
    state.boardId === null ? undefined : hueOfBoard(state, state.boardId),
  );
  const [typed, setTyped] = useState("");
  const [creating, setCreating] = useState(false);
  const [scope, setScope] = useState<Scope>("top");
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const rows: Row[] = useMemo(
    () =>
      typed.trim()
        ? findBoards(boards, typed).map(({ board, path }) => ({ board, depth: 0, path }))
        : boardTree(boards).map(({ board, depth }) => ({ board, depth, path: [] })),
    [boards, typed],
  );
  const count = rows.length + 2;
  const currentRow = rows.findIndex((row) => row.board.id === boardId);
  const [active, setActive] = useState(Math.max(0, currentRow));
  const at = Math.min(active, count - 1);

  useEffect(() => {
    list.current?.querySelector(`#board-option-${at}`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const choose = (index: number) => {
    const row = rows[index];
    if (row) {
      onClose();
      if (row.board.id !== boardId) void openBoard(row.board.id);
    } else if (index === rows.length) {
      setCreating(true);
    } else {
      onClose();
      open({ type: "settings" });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const step =
      event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")
        ? 1
        : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")
          ? -1
          : 0;
    if (step) setActive((at + step + count) % count);
    else if (event.key === "Enter") choose(at);
    else if (event.key === "Tab") return onClose();
    else return;
    event.preventDefault();
  };

  const onEscape = () => {
    if (creating) {
      setCreating(false);
      field.current?.focus();
      return true;
    }
    if (typed) {
      setTyped("");
      return true;
    }
    return false;
  };

  return (
    <Menu
      anchor={anchor}
      inside={[inside]}
      role="dialog"
      focus="none"
      label="Boards"
      className="board-switcher"
      onClose={onClose}
      onEscape={onEscape}
    >
      <label className="menu-search">
        <Search size={15} />
        <input
          ref={field}
          value={typed}
          placeholder="Switch to a board…"
          spellCheck={false}
          role="combobox"
          aria-expanded
          aria-controls="board-options"
          aria-activedescendant={`board-option-${at}`}
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div ref={list} id="board-options" className="board-rows" role="listbox" aria-label="Boards">
        {rows.map((row, index) => {
          const isCurrent = row.board.id === boardId;
          const shownName = isCurrent ? (name ?? row.board.name) : row.board.name;
          const tileHue = isCurrent ? hue : row.board.hue;
          return (
            <div
              key={row.board.id}
              id={`board-option-${index}`}
              role="option"
              aria-selected={isCurrent}
              className={`menu-item board-row${index === at ? " active" : ""}${isCurrent ? " current" : ""}`}
              title={shownName}
              onPointerMove={() => index !== at && setActive(index)}
              onClick={() => choose(index)}
            >
              {[...Array(row.depth).keys()].map((level) => (
                <span key={level} className="board-guide" aria-hidden />
              ))}
              <Tile
                className="board-tile"
                {...(tileHue === undefined ? {} : { hue: tileHue })}
                letters={initials(shownName)}
              />
              <span className="menu-words">
                <span className="board-name">{shownName}</span>
                {row.path.length > 0 && (
                  <span className="menu-desc">in {row.path.join(" › ")}</span>
                )}
              </span>
              {row.board.cards > 0 && <small className="board-count">{row.board.cards}</small>}
              <span className="board-mark" aria-hidden>
                {isCurrent && <HueDot hue={tileHue} size={6} empty="accent" />}
              </span>
            </div>
          );
        })}
        {!rows.length && <p className="menu-hint">No board is called “{typed}”.</p>}
      </div>
      <MenuSeparator />
      {creating ? (
        <>
          <NewBoard scope={scope} setScope={setScope} onDone={onClose} />
          <MenuSeparator />
        </>
      ) : (
        <div
          id={`board-option-${rows.length}`}
          role="option"
          aria-selected={false}
          className={`menu-item board-new${at === rows.length ? " active" : ""}`}
          onPointerMove={() => setActive(rows.length)}
          onClick={() => choose(rows.length)}
        >
          <span className="menu-icon">
            <Plus size={15} />
          </span>
          <span className="menu-words">
            <span className="menu-label">New board…</span>
          </span>
        </div>
      )}
      <div
        id={`board-option-${rows.length + 1}`}
        role="option"
        aria-selected={false}
        className={`menu-item board-settings-item${at === rows.length + 1 ? " active" : ""}`}
        onPointerMove={() => setActive(rows.length + 1)}
        onClick={() => choose(rows.length + 1)}
      >
        <span className="menu-icon">
          <Settings2 size={15} />
        </span>
        <span className="menu-words">
          <span className="menu-label">Board settings</span>
          <span className="menu-desc">Name, colour, rules, duplicate or delete</span>
        </span>
      </div>
    </Menu>
  );
}

export function BoardMenu() {
  const boardId = useApp((state) => state.boardId);
  const name = useApp((state) => state.board?.name);
  const hue = useApp((state) =>
    state.boardId === null ? undefined : hueOfBoard(state, state.boardId),
  );
  const [isOpen, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  if (boardId === null) return null;

  const ancestors: string[] = [];
  for (let at = parentBoard(boardId); at; at = parentBoard(at)) ancestors.unshift(at);
  const go = (id: string) => {
    close();
    if (id !== boardId) void openBoard(id);
  };

  return (
    <div className="board-menu">
      <nav ref={nav} className="crumbs" aria-label="Where this board sits" data-tauri-drag-region>
        {ancestors.map((id) => (
          <Crumb key={id} id={id} onGo={go} />
        ))}
        <button
          ref={button}
          type="button"
          className="icon-button crumb-current"
          data-tip="Switch boards, new board, settings"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={() => (isOpen ? close() : setOpen(true))}
        >
          <HueDot hue={hue} halo />
          <span>{name}</span>
          <ChevronDown size={13} />
        </button>
      </nav>
      {isOpen && <BoardSwitcher anchor={button} inside={nav} onClose={close} />}
    </div>
  );
}
