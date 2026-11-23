import { type CSSProperties, type ReactNode, useEffect, useMemo } from "react";
import { TITLE_BAR } from "../bindings/Calls";
import { unreachable } from "../domain/exhaustive";
import { cannotOpen } from "../domain/notices";
import { PRODUCT_NAME, windowTitle } from "../domain/product";
import { saveStateOf, saveWords } from "../domain/saving";
import { input, start, useWindow } from "../state/store";
import { Canvas } from "./Canvas";
import { Floating } from "./Floating";
import { KeyboardIcon } from "./icons";
import { ShortcutList } from "./ShortcutList";
import { Toast } from "./Toast";
import { Tooltip } from "./Tooltip";
import { useWindowKeys } from "./windowKeys";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/chrome.css";
import "./styles/canvas.css";
import "./styles/markdown.css";
import "./styles/menus.css";

const CHROME: CSSProperties = {
  ["--bar-height" as string]: `${TITLE_BAR.height}px`,
  ["--content-inset" as string]: `${TITLE_BAR.contentInset}px`,
};

function Page({ children }: { readonly children: ReactNode }) {
  return (
    <main className="page">
      <p className="notice">{children}</p>
      <Floating notices={<Toast />} />
    </main>
  );
}

function Body() {
  const board = useWindow((state) => state.board);
  switch (board.kind) {
    case "opening":
      return <Page>Opening…</Page>;
    case "preview":
      return <Page>This page shows a board only inside the desktop app.</Page>;
    case "failed":
      return <Page>{cannotOpen(board.error, board.path)}</Page>;
    case "open":
      return <Canvas snapshot={board.snapshot} problem={board.problem} />;
    default:
      return unreachable(board);
  }
}

function SaveStatus() {
  const sessions = useWindow((state) => state.sessions);
  const saving = useMemo(() => saveStateOf(sessions.values()), [sessions]);
  const { word, tip } = saveWords(saving);
  const shown = saving.kind === "saved" || saving.kind === "saving" ? saving.kind : "error";
  return (
    <span className={`save-status ${shown}`} role="status" data-save={saving.kind} data-tip={tip}>
      {shown === "error" ? (
        <span className="save-word">{word}</span>
      ) : (
        <span className="sr-only">{word}</span>
      )}
    </span>
  );
}

function ShortcutsButton() {
  return (
    <button
      type="button"
      className="icon-button tip-end"
      data-tip="Keyboard shortcuts"
      data-command="shortcuts"
      aria-label="Keyboard shortcuts"
      onClick={() => input({ type: "command", command: "shortcuts" })}
    >
      <KeyboardIcon />
    </button>
  );
}

function TitleBar() {
  const board = useWindow((state) => state.board);
  const name = board.kind === "open" ? board.snapshot.board.name : PRODUCT_NAME;
  const count = board.kind === "open" ? board.snapshot.notes.length : null;
  useEffect(() => {
    document.title = windowTitle(board.kind === "open" ? board.snapshot.board.name : null);
  }, [board]);
  return (
    <header className="title-bar" data-tauri-drag-region>
      <h1 data-tauri-drag-region>{name}</h1>
      {count !== null && <SaveStatus />}
      {count !== null && (
        <span className="card-count" data-tauri-drag-region>
          {count === 1 ? "1 card" : `${count} cards`}
        </span>
      )}
      <span className="spacer" data-tauri-drag-region />
      <ShortcutsButton />
    </header>
  );
}

export function App() {
  useEffect(() => {
    void start();
  }, []);
  useWindowKeys();
  return (
    <div className="app" style={CHROME}>
      <TitleBar />
      <Body />
      <ShortcutList />
      <Tooltip />
    </div>
  );
}
