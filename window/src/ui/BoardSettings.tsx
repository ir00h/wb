import { ChevronRight, Copy, Magnet, ScrollText, Trash2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { liveCards } from "../domain/geometry";
import { boardPath, initials } from "../domain/palette";
import {
  colourBoard,
  deleteBoard,
  duplicateBoard,
  open,
  openRules,
  renameBoard,
  setUi,
  useHasRules,
} from "../state/actions";
import { hueOfBoard, useApp } from "../state/store";
import { HuePicker } from "./HuePicker";
import { Toggle } from "./SectionSettings";
import { Tile } from "./Tile";

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="setting-group">
      <header>
        <h3>{title}</h3>
        {hint && <small>{hint}</small>}
      </header>
      {children}
    </section>
  );
}

function ActionRow({
  icon,
  title,
  text,
  onClick,
  className = "",
  disabled = false,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  onClick: () => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`setting-toggle setting-row-action ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="setting-icon">{icon}</span>
      <span className="setting-words">
        <b>{title}</b>
        <small>{text}</small>
      </span>
      <ChevronRight size={16} className="setting-chevron" />
    </button>
  );
}

function NameField({ name }: { name: string }) {
  const [typed, setTyped] = useState(name);
  useEffect(() => setTyped(name), [name]);
  const commit = () => {
    if (typed.trim() && typed.trim() !== name) renameBoard(typed);
    else setTyped(name);
  };
  return (
    <input
      className="setting-name board-name-field"
      value={typed}
      maxLength={80}
      placeholder="Board name"
      aria-label="Board name"
      spellCheck={false}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape" && typed !== name) {
          event.preventDefault();
          event.stopPropagation();
          setTyped(name);
        }
      }}
    />
  );
}

export function BoardSettings() {
  const boardId = useApp((state) => state.boardId ?? "");
  const name = useApp((state) => state.board?.name ?? "");
  const hue = useApp((state) => hueOfBoard(state, state.boardId ?? ""));
  const path = useApp((state) => boardPath(state.boards, state.boardId ?? "").join(" › "));
  const notes = useApp((state) =>
    state.board ? liveCards(state.board).filter(([, card]) => card.kind !== "rules").length : 0,
  );
  const sections = useApp((state) => Object.keys(state.board?.sections ?? {}).length);
  const inner = useApp(
    (state) => state.boards.filter((board) => board.id.startsWith(`${state.boardId}/`)).length,
  );
  const canDelete = useApp((state) =>
    state.boards.some(
      (board) => board.id !== state.boardId && !board.id.startsWith(`${state.boardId}/`),
    ),
  );
  const hasRules = useHasRules();
  const snap = useApp((state) => state.board?.ui.snap !== false);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), []);

  const counts: [number, string, string][] = [
    [notes, "note", "notes"],
    [sections, "section", "sections"],
    [inner, "board inside", "boards inside"],
  ];

  return (
    <div
      className={`section-settings board-settings${hue === undefined ? " no-hue" : ""}`}
      style={hue === undefined ? undefined : { ["--hue" as string]: hue }}
    >
      <div className="setting-head">
        <Tile className="board-settings-tile" hue={hue} letters={initials(name)} />
        <div className="board-settings-title">
          <NameField name={name} />
          <p className="board-where">
            {path ? `Inside ${path}` : "A board at the top of your boards folder"} ·{" "}
            <code>{boardId}</code>
          </p>
        </div>
      </div>

      <div className="board-counts">
        {counts.map(([count, one, many]) => (
          <span key={one} className="board-count-pill">
            <b>{count}</b> {count === 1 ? one : many}
          </span>
        ))}
      </div>

      <Group title="Colour" hint="Beside its name, under the bar, and on the cards that open it">
        <HuePicker
          label="Colour of this board"
          value={hue}
          onPick={(picked) => picked !== undefined && colourBoard(picked)}
          onClear={() => colourBoard(null)}
        />
      </Group>

      <Group title="Canvas">
        <Toggle
          icon={<Magnet size={16} />}
          title="Snap while dragging"
          text="Cards and sections line up with the edges and middles of those near them. Hold ⌘ to move freely for once."
          on={snap}
          onChange={(on) => setUi({ snap: on })}
        />
      </Group>

      <Group title="Rules for agents">
        <ActionRow
          icon={<ScrollText size={16} />}
          title={hasRules ? "Open the rules" : "Write rules for agents"}
          text={
            hasRules
              ? "How this board is used. Agents read them before they change anything here."
              : "A first version is made from the sections and tags. Agents follow it on this board."
          }
          className={hasRules ? "rules-row" : "rules-row missing"}
          onClick={() => void openRules()}
        />
      </Group>

      <Group title="Copy">
        <ActionRow
          icon={<Copy size={16} />}
          title="Duplicate this board"
          text="A copy with its notes, pictures and the boards inside it, beside this one."
          onClick={() => void duplicateBoard()}
        />
      </Group>

      <footer className="setting-foot danger-zone">
        {!confirming ? (
          <button
            type="button"
            className="setting-danger"
            disabled={!canDelete}
            title={canDelete ? undefined : "The last board cannot be deleted"}
            onClick={() => setConfirming(true)}
          >
            <Trash2 size={14} />
            Delete this board…
          </button>
        ) : (
          <div className="confirm-delete" role="alertdialog" aria-label="Delete this board?">
            <div className="confirm-text">
              <TriangleAlert size={16} />
              <span>
                Delete “{name}”
                {inner ? ` and the ${inner === 1 ? "board" : `${inner} boards`} inside it` : ""}?
                Its folder moves to the <code>.trash</code> folder of your boards folder.
              </span>
            </div>
            <div className="confirm-buttons">
              <button type="button" className="setting-action" onClick={() => setConfirming(false)}>
                Keep it
              </button>
              <button
                type="button"
                className="setting-danger solid"
                onClick={() => {
                  open(null);
                  void deleteBoard();
                }}
              >
                <Trash2 size={14} />
                Delete board
              </button>
            </div>
          </div>
        )}
        {!canDelete && <small className="setting-note">The last board cannot be deleted.</small>}
      </footer>
    </div>
  );
}
