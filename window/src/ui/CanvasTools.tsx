import {
  Copy,
  Maximize,
  Minus,
  Plus,
  Redo2,
  ScanSearch,
  SquareDashed,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { deleteCards, duplicateCards, select, wrapInSection } from "../state/actions";
import { redo, undo } from "../state/session";
import { useApp } from "../state/store";
import { useView } from "../state/view";
import { ADDABLES, addAt } from "./adding";
import { tipOf } from "./commands";
import { ToolButton } from "./Toolbar";
import { fitAll, fitSelection, zoomBy, zoomToActualSize } from "./viewport";

function AddTools() {
  return (
    <div
      className="canvas-tools add-tools"
      role="toolbar"
      aria-label="Add to the board"
      aria-orientation="vertical"
    >
      {ADDABLES.map(({ kind, name, command, tip, icon: Icon }) => (
        <ToolButton
          key={kind}
          tip={tipOf(tip, command)}
          tipAt="side"
          className={`add-${kind}`}
          onClick={() => addAt(kind)}
        >
          <Icon size={17} />
          <span className="sr-only">{name}</span>
        </ToolButton>
      ))}
    </div>
  );
}

function ZoomLevel() {
  const percent = useView((view) => Math.round(view.zoom * 100));
  return (
    <button
      type="button"
      className="icon-button zoom-level tip-up"
      data-tip={tipOf("Zoom to 100%", "zoom-100")}
      onClick={zoomToActualSize}
    >
      {percent}%
    </button>
  );
}

function ViewControls() {
  const canUndo = useApp((state) => state.canUndo);
  const canRedo = useApp((state) => state.canRedo);
  const hasSelection = useApp(
    (state) => state.selected.length > 0 || state.open?.type === "section",
  );
  return (
    <div className="canvas-tools view-tools" role="toolbar" aria-label="Undo and zoom">
      <div className="group history-group">
        <ToolButton tip={tipOf("Undo", "undo")} tipAt="up" onClick={undo} disabled={!canUndo}>
          <Undo2 size={16} />
        </ToolButton>
        <ToolButton tip={tipOf("Redo", "redo")} tipAt="up" onClick={redo} disabled={!canRedo}>
          <Redo2 size={16} />
        </ToolButton>
      </div>
      <span className="divider" />
      <div className="group zoom-group">
        <ToolButton tip={tipOf("Zoom out", "zoom-out")} tipAt="up" onClick={() => zoomBy(0.8)}>
          <Minus size={16} />
        </ToolButton>
        <ZoomLevel />
        <ToolButton tip={tipOf("Zoom in", "zoom-in")} tipAt="up" onClick={() => zoomBy(1.25)}>
          <Plus size={16} />
        </ToolButton>
        <ToolButton tip={tipOf("Fit everything", "fit-all")} tipAt="up" onClick={fitAll}>
          <Maximize size={16} />
        </ToolButton>
        <ToolButton
          tip={tipOf("Zoom to selection", "fit-selection")}
          tipAt="up"
          className="tip-end"
          onClick={fitSelection}
          disabled={!hasSelection}
        >
          <ScanSearch size={16} />
        </ToolButton>
      </div>
    </div>
  );
}

function SelectionBar() {
  const count = useApp((state) => state.selected.length);
  if (count < 2) return null;
  const selected = () => useApp.getState().selected;
  return (
    <div className="canvas-tools selection-bar" role="toolbar" aria-label="Selected cards">
      <span className="selection-count">{count} cards selected</span>
      <ToolButton
        tip={tipOf("Section around them", "wrap-in-section")}
        label="Section"
        onClick={() => wrapInSection(selected())}
      >
        <SquareDashed size={15} />
      </ToolButton>
      <ToolButton
        tip={tipOf("Duplicate", "duplicate")}
        label="Duplicate"
        onClick={() => duplicateCards(selected())}
      >
        <Copy size={15} />
      </ToolButton>
      <span className="divider" />
      <ToolButton
        tip={tipOf("Delete", "delete")}
        className="danger"
        onClick={() => deleteCards(selected())}
      >
        <Trash2 size={15} />
      </ToolButton>
      <ToolButton tip={tipOf("Clear the selection", "escape")} onClick={() => select([])}>
        <X size={15} />
      </ToolButton>
    </div>
  );
}

export function CanvasTools() {
  return (
    <>
      <AddTools />
      <SelectionBar />
      <ViewControls />
    </>
  );
}
