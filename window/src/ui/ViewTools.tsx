import { type MouseEvent, type ReactNode, useMemo } from "react";
import type { NoteId } from "../bindings/NoteId";
import type { CommandId } from "../domain/commands";
import { selectedIn } from "../domain/selection";
import { useWindow } from "../state/store";
import { FitIcon, FitSelectionIcon, MinusIcon, PlusIcon } from "./icons";
import { usePercentOnScreen } from "./zoomOnScreen";

export type RunCommand = (command: CommandId) => void;

function keepFocus(event: MouseEvent) {
  event.preventDefault();
}

function ToolButton({
  command,
  run,
  className = "",
  disabled = false,
  children,
}: {
  readonly command: CommandId;
  readonly run: RunCommand;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`icon-button tip-up${className === "" ? "" : ` ${className}`}`}
      data-command={command}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={() => run(command)}
    >
      {children}
    </button>
  );
}

function ZoomLevel({ run }: { readonly run: RunCommand }) {
  const percent = usePercentOnScreen();
  return (
    <ToolButton command="actualSize" run={run} className="zoom-level">
      <span data-zoom-level>{percent}%</span>
    </ToolButton>
  );
}

export function ViewTools({
  notes,
  run,
}: {
  readonly notes: readonly NoteId[];
  readonly run: RunCommand;
}) {
  const selection = useWindow((state) => state.input.selection);
  const nothingSelected = useMemo(
    () => selectedIn(selection, notes).length === 0,
    [selection, notes],
  );
  return (
    <div className="canvas-tools view-tools" role="toolbar" aria-label="Zoom">
      <div className="group zoom-group">
        <ToolButton command="zoomOut" run={run}>
          <MinusIcon />
        </ToolButton>
        <ZoomLevel run={run} />
        <ToolButton command="zoomIn" run={run}>
          <PlusIcon />
        </ToolButton>
        <ToolButton command="fitAll" run={run}>
          <FitIcon />
        </ToolButton>
        <ToolButton command="fitSelection" run={run} className="tip-end" disabled={nothingSelected}>
          <FitSelectionIcon />
        </ToolButton>
      </div>
    </div>
  );
}
