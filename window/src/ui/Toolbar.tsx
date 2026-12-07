import {
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  Keyboard,
  Magnet,
  PanelLeft,
  PanelRight,
  RotateCcw,
  ScrollText,
  Search,
  Settings2,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useRef, useState } from "react";
import {
  chooseWorkspace,
  goBack,
  goForward,
  open,
  openRules,
  restoreLastDeleted,
  setUi,
  togglePanel,
  useHasRules,
} from "../state/actions";
import { useApp } from "../state/store";
import { BoardMenu } from "./BoardMenu";
import { keysOf, tipOf } from "./commands";
import { middleTruncate } from "./floating";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./menu";
import { openPalette, openShortcuts } from "./overlays";
import { TagFilter } from "./TagFilter";

export function ToolButton({
  tip,
  label,
  onClick,
  disabled,
  active,
  children,
  tipAt,
  className = "",
}: {
  tip: string;
  label?: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
  tipAt?: "left" | "right" | "side" | "up";
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button${active ? " active" : ""}${tipAt ? ` tip-${tipAt}` : ""}${className ? ` ${className}` : ""}`}
      data-tip={tip}
      aria-label={tip.split("  ")[0]}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
      {label && <span className="label">{label}</span>}
    </button>
  );
}

function History() {
  const canBack = useApp((state) => state.history.back.length > 0);
  const canForward = useApp((state) => state.history.forward.length > 0);
  return (
    <div className="group nav-group">
      <ToolButton
        tip={tipOf("Back to the board before", "back")}
        tipAt="left"
        onClick={() => void goBack()}
        disabled={!canBack}
      >
        <ChevronLeft size={17} />
      </ToolButton>
      <ToolButton
        tip={tipOf("Forward", "forward")}
        onClick={() => void goForward()}
        disabled={!canForward}
      >
        <ChevronRight size={17} />
      </ToolButton>
    </div>
  );
}

export function SaveStatus() {
  const save = useApp((state) => state.save);
  const saveError = useApp((state) => state.saveError);
  return (
    <span
      className={`save-status ${save}`}
      role="status"
      data-save={save}
      data-tip={
        {
          saved: "Every change is saved to your boards folder",
          saving: "Saving…",
          error: saveError ?? "Not saved",
        }[save]
      }
    >
      <span className="sr-only">
        {{ saved: "Saved", saving: "Saving", error: "Not saved" }[save]}
      </span>
      {save === "error" && <span className="save-word">Not saved</span>}
    </span>
  );
}

function More() {
  const deleted = useApp(
    (state) => Object.values(state.board?.cards ?? {}).filter((card) => card.deleted).length,
  );
  const workspace = useApp((state) => state.workspace);
  const snap = useApp((state) => state.board?.ui.snap !== false);
  const [isOpen, setOpen] = useState<"keys" | "pointer" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(null), []);
  const run = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <div className="more">
      <button
        type="button"
        ref={button}
        className={`icon-button tip-right${isOpen ? " active" : ""}`}
        data-tip="More"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={!!isOpen}
        onClick={(event) => setOpen(isOpen ? null : event.detail === 0 ? "keys" : "pointer")}
      >
        <Ellipsis size={16} />
      </button>
      {isOpen && (
        <Menu
          anchor={button}
          inside={[button]}
          align="end"
          label="More"
          className="more-menu"
          focus={isOpen === "keys" ? "first" : "menu"}
          returnTo={button.current}
          onClose={close}
        >
          <MenuItem
            icon={<Search size={15} />}
            label="Search and commands"
            keys={keysOf("palette")}
            onSelect={run(() => openPalette(null, button.current))}
          />
          <MenuItem
            icon={<Settings2 size={15} />}
            label="Board settings"
            onSelect={run(() => open({ type: "settings" }))}
          />
          <MenuItem
            icon={<Magnet size={15} />}
            label="Snap while dragging"
            description={snap ? "On. Hold ⌘ to move freely" : "Off"}
            keys={keysOf("snap")}
            checked={snap}
            onSelect={run(() => setUi({ snap: !snap }))}
          />
          <MenuItem
            icon={<RotateCcw size={15} />}
            label="Restore the last deleted card"
            description={
              deleted ? `${deleted} deleted on this board` : "Nothing deleted on this board"
            }
            disabled={!deleted}
            onSelect={run(restoreLastDeleted)}
          />
          <MenuItem
            icon={<Keyboard size={15} />}
            label="Keyboard shortcuts"
            keys={keysOf("shortcuts")}
            onSelect={run(() => openShortcuts(button.current))}
          />
          <MenuSeparator />
          <MenuLabel>Boards folder</MenuLabel>
          <MenuItem
            className="workspace-item"
            icon={<FolderOpen size={15} />}
            label="Change the boards folder…"
            description={<span title={workspace}>{middleTruncate(workspace, 40)}</span>}
            onSelect={run(() => void chooseWorkspace())}
          />
        </Menu>
      )}
    </div>
  );
}

function RulesButton() {
  const hasRules = useHasRules();
  return (
    <ToolButton
      tip={
        hasRules ? "The board's rules for agents" : "Write rules for agents working on this board"
      }
      className={`rules-button${hasRules ? "" : " missing"}`}
      onClick={() => void openRules()}
    >
      <ScrollText size={16} />
    </ToolButton>
  );
}

export function Toolbar() {
  const outlineOpen = useApp((state) => state.board?.ui.outlineOpen);
  const panelOpen = useApp((state) => state.open !== null);

  return (
    <header className="toolbar" data-tauri-drag-region>
      {!outlineOpen && (
        <ToolButton
          tip={tipOf("Show the outline", "outline")}
          tipAt="left"
          onClick={() => setUi({ outlineOpen: true })}
        >
          <PanelLeft size={16} />
        </ToolButton>
      )}
      <History />
      <BoardMenu />
      <SaveStatus />

      <span className="spacer" data-tauri-drag-region />

      <TagFilter />
      {!outlineOpen && (
        <ToolButton
          tip={tipOf("Search and commands", "palette")}
          className="search-button"
          onClick={() => openPalette(null, document.querySelector(".search-button"))}
        >
          <Search size={16} />
        </ToolButton>
      )}
      <span className="divider" />
      <div className="group bar-actions">
        <RulesButton />
        <ToolButton
          tip={tipOf(`${panelOpen ? "Hide" : "Show"} the panel`, "panel")}
          tipAt="right"
          className="panel-button"
          active={panelOpen}
          onClick={togglePanel}
        >
          <PanelRight size={16} />
        </ToolButton>
        <More />
      </div>
    </header>
  );
}
