import type { CSSProperties } from "react";
import { useEffect, useRef } from "react";
import { TITLE_BAR } from "../bindings/Calls";
import { inApp } from "../state/outside";
import { start } from "../state/session";
import { useApp } from "../state/store";
import { Canvas } from "./Canvas";
import { CanvasMenu } from "./CanvasMenu";
import { CanvasTools } from "./CanvasTools";
import { useBoardTint } from "./colour";
import "./dropZones";
import { Notice } from "./Notice";
import { Outline } from "./Outline";
import { useOverlay } from "./overlays";
import { Palette } from "./Palette";
import { Panel } from "./Panel";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { useShortcuts } from "./shortcuts";
import { Toolbar } from "./Toolbar";
import { Tooltip } from "./Tooltip";

const titleBarSpace = {
  "--bar-height": `${TITLE_BAR.height}px`,
  "--title-inset": `${TITLE_BAR.contentInset}px`,
} as CSSProperties;

function Stage() {
  const stage = useRef<HTMLElement>(null);
  useBoardTint(stage);
  return (
    <main ref={stage} className="stage">
      <Toolbar />
      <Canvas />
      <CanvasTools />
      <Notice />
    </main>
  );
}

function Overlays() {
  const overlay = useOverlay();
  if (overlay?.kind === "palette") return <Palette page={overlay.page} />;
  if (overlay?.kind === "shortcuts") return <ShortcutsDialog />;
  return null;
}

export default function App() {
  const status = useApp((state) => state.status);
  const error = useApp((state) => state.error);
  const hasBoard = useApp((state) => state.board !== null);
  const outlineOpen = useApp((state) => state.board?.ui.outlineOpen ?? false);
  const panelOpen = useApp((state) => state.open !== null);
  useShortcuts();

  useEffect(() => {
    void start();
  }, []);

  if (status === "error")
    return <main className="notice">The board could not be opened. {error}</main>;
  if (!hasBoard) return <main className="notice">Opening…</main>;

  return (
    <div
      className={`app${inApp ? " in-app" : ""}${outlineOpen ? " has-outline" : ""}`}
      style={inApp ? titleBarSpace : undefined}
    >
      {outlineOpen && <Outline />}
      <Stage />
      <CanvasMenu />
      {panelOpen && <Panel />}
      <Overlays />
      <Tooltip />
    </div>
  );
}
