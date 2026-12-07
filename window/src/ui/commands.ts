import { liveCards } from "../domain/geometry";
import { boardTree } from "../domain/palette";
import {
  deleteCards,
  duplicateCards,
  goBack,
  goForward,
  moveToNextSection,
  open,
  openBoardCard,
  select,
  setEditing,
  setFullScreen,
  setPositions,
  setUi,
  togglePanel,
  toggleStack,
  unstackCards,
  wrapInSection,
} from "../state/actions";
import { openBoard, redo, settle, undo } from "../state/session";
import { stackIndex } from "../state/stacks";
import { currentBoard, useApp } from "../state/store";
import { leaveVersions, makeHead, stepVersions, toggleVersions } from "../state/versions";
import type { Addable } from "./adding";
import { addAt } from "./adding";
import { hideCanvasMenu } from "./canvasMenuState";
import type { Chord, Press, Scope, Situation } from "./chords";
import { matches, parseKeys, scopeAllows } from "./chords";
import { stepNote } from "./navigate";
import { closeOverlay, currentOverlay, openPalette, openShortcuts } from "./overlays";
import { GESTURES, gestureWords } from "./presses";
import { fitAll, fitSelection, zoomBy, zoomToActualSize } from "./viewport";

export type { Scope, Situation } from "./chords";

export interface Command {
  id: string;
  label: string;
  keys?: string[];
  alsoKeys?: string[];
  how?: string;
  scope: Scope;
  fullScreen?: boolean;
  anyShift?: boolean;
  when?: (situation: Situation) => boolean;
  run?: (press: Press | null) => unknown;
  keepDefault?: boolean;
}

const togglePalette = () => (currentOverlay()?.kind === "palette" ? closeOverlay() : openPalette());
const toggleSnap = () => setUi({ snap: currentBoard().ui.snap === false });
const add = (kind: Addable) => () => addAt(kind);

function nudge(press: Press | null): boolean {
  if (!press) return false;
  const step = press.shiftKey ? 10 : 1;
  const [dx = 0, dy = 0] = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  }[press.key] ?? [0, 0];
  const { selected } = useApp.getState();
  const board = currentBoard();
  const moved = selected.flatMap((id) => {
    const card = board.cards[id];
    return card ? [[id, { x: card.x + dx, y: card.y + dy }] as const] : [];
  });
  if ((!dx && !dy) || !moved.length) return false;
  setPositions(Object.fromEntries(moved));
  settle();
  return true;
}

function switchBoard(press: Press | null): boolean {
  const state = useApp.getState();
  const board = press && boardTree(state.boards)[Number(press.key) - 1]?.board;
  if (!board) return false;
  closeOverlay();
  if (board.id !== state.boardId) void openBoard(board.id);
  return true;
}

function enter(): void {
  const id = useApp.getState().selected[0] ?? null;
  if (id !== null && currentBoard().cards[id]?.kind === "board") void openBoardCard(id);
  else setEditing(id);
}

function pressEscape(): void {
  hideCanvasMenu();
  if (useApp.getState().open) {
    open(null);
    return;
  }
  select([]);
  setEditing(null);
}

const selected = () => useApp.getState().selected;

const selectedStacks = () => {
  const { ofCard } = stackIndex(currentBoard());
  return [
    ...new Set(
      selected().flatMap((id) => {
        const stack = ofCard.get(id);
        return stack ? [stack] : [];
      }),
    ),
  ];
};

function toggleSelectedStacks(): boolean {
  const stacks = selectedStacks();
  if (!stacks.length) return false;
  const open = !stacks.every((stack) => stack.open);
  for (const stack of stacks) toggleStack(stack.key, open);
  return true;
}

function unstackSelected(): boolean {
  const { ofCard } = stackIndex(currentBoard());
  const stacked = selected().filter((id) => ofCard.has(id));
  if (!stacked.length) return false;
  unstackCards(stacked);
  return true;
}

export const COMMANDS: Command[] = [
  {
    id: "palette",
    label: "Search notes, sections, boards and actions",
    keys: ["⌘K"],
    scope: "global",
    when: (s) => !s.handled,
    run: togglePalette,
  },
  {
    id: "palette-anywhere",
    label: "The same, also while writing in a note",
    keys: ["⌘P"],
    scope: "global",
    run: togglePalette,
  },
  {
    id: "switch-board",
    label: "Switch to one of the first nine boards",
    keys: ["⌘1–9"],
    scope: "global",
    run: switchBoard,
  },
  {
    id: "shortcuts",
    label: "This list of keys",
    keys: ["?"],
    anyShift: true,
    scope: "canvas",
    run: () => openShortcuts(),
  },

  { id: "zoom", label: "Zoom", how: "Pinch or ⌘-scroll", scope: "pointer" },
  {
    id: "zoom-in",
    label: "Zoom in",
    keys: ["⌘↑"],
    alsoKeys: ["⌘=", "⌘+"],
    anyShift: true,
    scope: "canvas",
    run: () => zoomBy(1.25),
  },
  {
    id: "zoom-out",
    label: "Zoom out",
    keys: ["⌘↓"],
    alsoKeys: ["⌘-"],
    scope: "canvas",
    run: () => zoomBy(0.8),
  },
  { id: "zoom-100", label: "Zoom to 100%", keys: ["⌘0"], scope: "canvas", run: zoomToActualSize },
  { id: "fit-all", label: "Fit everything", keys: ["⇧1"], scope: "canvas", run: fitAll },
  {
    id: "fit-selection",
    label: "Zoom to the selection",
    keys: ["⇧2"],
    scope: "canvas",
    run: () => void fitSelection(),
  },

  { id: "add-note", label: "Sticky note", keys: ["T"], scope: "canvas", run: add("note") },
  { id: "add-card", label: "Card", keys: ["N"], scope: "canvas", run: add("card") },
  { id: "add-picture", label: "Picture", keys: ["⌘U"], scope: "canvas", run: add("picture") },
  { id: "add-section", label: "Section", keys: ["G"], scope: "canvas", run: add("section") },
  {
    id: "add-whiteboard",
    label: "Whiteboard inside this one",
    keys: ["W"],
    scope: "canvas",
    run: add("whiteboard"),
  },
  {
    id: "add-note-here",
    label: "A note right there",
    how: "Double-click empty space",
    scope: "pointer",
  },
  {
    id: "add-here",
    label: "Anything right there",
    how: "Right-click empty space",
    scope: "pointer",
  },

  { id: "open-card", label: "Open on the right", how: "Click", scope: "pointer" },
  {
    id: "edit",
    label: "Write in it on the canvas",
    keys: ["Enter"],
    scope: "canvas",
    when: (s) => s.selected === 1 && !s.onButton,
    run: enter,
  },
  {
    id: "move-next",
    label: "Move to the next section",
    keys: ["⌘Enter"],
    scope: "canvas",
    when: (s) => s.selected > 0 && !s.onButton,
    run: () => moveToNextSection(selected()),
  },
  {
    id: "stack",
    label: "Stack the selected notes, or rename their stack",
    keys: ["⇧⌘S"],
    scope: "canvas",
    when: (s) => s.selected > 0,
    run: () => openPalette("stack"),
  },
  {
    id: "stack-onto",
    label: "Put on a stack",
    how: "Drag a card onto a card or a pile",
    scope: "pointer",
  },
  {
    id: "toggle-stack",
    label: "Open or close a stack",
    keys: ["⌥Enter"],
    scope: "canvas",
    when: (s) => s.selected > 0 && !s.onButton,
    run: toggleSelectedStacks,
  },
  {
    id: "unstack",
    label: "Take out of its stack",
    keys: ["⇧⌘U"],
    scope: "canvas",
    when: (s) => s.selected > 0,
    run: unstackSelected,
  },
  {
    id: "select-all",
    label: "Select all",
    keys: ["⌘A"],
    scope: "canvas",
    run: () => select(liveCards(currentBoard()).map(([id]) => id)),
  },
  {
    id: "duplicate",
    label: "Duplicate",
    keys: ["⌘D"],
    scope: "canvas",
    run: () => duplicateCards(selected()),
  },
  {
    id: "nudge",
    label: "Nudge",
    how: "⌥-arrows",
    alsoKeys: ["⌥←", "⌥→", "⌥↑", "⌥↓"],
    anyShift: true,
    scope: "canvas",
    when: (s) => s.selected > 0,
    run: nudge,
  },
  { id: "snap", label: "Snapping on and off", keys: ["⌥S"], scope: "canvas", run: toggleSnap },
  {
    id: "move-freely",
    label: "Move or resize without snapping",
    how: "Hold ⌘ once the drag has started",
    scope: "pointer",
  },
  ...GESTURES.map(
    ({ id, label }): Command => ({ id, label, how: gestureWords(id), scope: "pointer" }),
  ),
  {
    id: "delete",
    label: "Delete",
    keys: ["⌫"],
    alsoKeys: ["⌦"],
    scope: "canvas",
    when: (s) => s.selected > 0,
    run: () => deleteCards(selected()),
  },
  {
    id: "copy",
    label: "Copy the selected notes",
    keys: ["⌘C"],
    scope: "canvas",
    when: (s) => s.selected > 0,
    run: () => undefined,
    keepDefault: true,
  },
  {
    id: "paste",
    label: "Paste copied notes or pictures where the pointer is",
    keys: ["⌘V"],
    scope: "canvas",
    run: () => undefined,
    keepDefault: true,
  },
  {
    id: "wrap-in-section",
    label: "Section around the selection",
    keys: ["⌘G"],
    scope: "canvas",
    run: () => wrapInSection(selected()),
  },

  {
    id: "back",
    label: "Back to the board before",
    keys: ["⌘["],
    anyShift: true,
    scope: "canvas",
    run: goBack,
  },
  {
    id: "forward",
    label: "Forward to the next board",
    keys: ["⌘]"],
    anyShift: true,
    scope: "canvas",
    run: goForward,
  },
  {
    id: "outline",
    label: "Outline",
    keys: ["⌘\\"],
    anyShift: true,
    scope: "typing-ok",
    run: () => setUi({ outlineOpen: !currentBoard().ui.outlineOpen }),
  },
  {
    id: "panel",
    label: "Panel",
    keys: ["⌥⌘\\"],
    anyShift: true,
    scope: "typing-ok",
    run: togglePanel,
  },
  {
    id: "full-screen",
    label: "The open note full screen",
    keys: ["⇧⌘F"],
    scope: "typing-ok",
    when: (s) => s.cardOpen,
    run: () => setFullScreen(!useApp.getState().fullScreen),
  },
  {
    id: "next-note",
    label: "Next note",
    keys: ["⌃⌘↓"],
    scope: "typing-ok",
    when: (s) => s.cardOpen && !s.composing,
    run: () => stepNote(1),
  },
  {
    id: "previous-note",
    label: "Previous note",
    keys: ["⌃⌘↑"],
    scope: "typing-ok",
    when: (s) => s.cardOpen && !s.composing,
    run: () => stepNote(-1),
  },
  { id: "undo", label: "Undo", keys: ["⌘Z"], scope: "canvas", fullScreen: true, run: undo },
  { id: "redo", label: "Redo", keys: ["⇧⌘Z"], scope: "canvas", fullScreen: true, run: redo },
  {
    id: "leave-full-screen",
    label: "Back to the panel from full screen",
    keys: ["Esc"],
    anyShift: true,
    scope: "canvas",
    fullScreen: true,
    when: (s) => s.fullScreen && !s.versions,
    run: () => setFullScreen(false),
    keepDefault: true,
  },
  {
    id: "escape",
    label: "Close a menu, the panel, the selection",
    keys: ["Esc"],
    anyShift: true,
    scope: "canvas",
    when: (s) => !s.fullScreen && !s.versions,
    run: pressEscape,
    keepDefault: true,
  },

  {
    id: "versions",
    label: "The open note’s versions",
    keys: ["⇧⌘H"],
    scope: "typing-ok",
    when: (s) => s.cardOpen,
    run: toggleVersions,
  },
  {
    id: "older-version",
    label: "Older version",
    keys: ["⌃⌘←"],
    scope: "typing-ok",
    when: (s) => !!s.versions && !s.composing,
    run: () => stepVersions(-1),
  },
  {
    id: "newer-version",
    label: "Newer version",
    keys: ["⌃⌘→"],
    scope: "typing-ok",
    when: (s) => !!s.versions && !s.composing,
    run: () => stepVersions(1),
  },
  {
    id: "make-head",
    label: "Make the version shown what the note says (its head)",
    keys: ["⇧⌘Enter"],
    scope: "canvas",
    fullScreen: true,
    when: (s) => !!s.versions,
    run: () => void makeHead(),
  },
  {
    id: "close-versions",
    label: "Out of a merge, then back to the note",
    keys: ["Esc"],
    anyShift: true,
    scope: "typing-ok",
    when: (s) => !!s.versions && !s.composing,
    run: leaveVersions,
  },

  { id: "format", label: "Bold, italic, code", keys: ["⌘B", "⌘I", "⌘E"], scope: "editor" },
  { id: "link", label: "Link", keys: ["⌘K"], scope: "editor" },
  { id: "blocks", label: "Blocks: headings, lists, tables…", keys: ["/"], scope: "editor" },
  { id: "note-link", label: "Link to another note", keys: ["[["], scope: "editor" },
  {
    id: "filter-tag",
    label: "Filter by a tag on a card",
    how: "⌥-click the tag",
    scope: "pointer",
  },
  {
    id: "open-attachment",
    label: "Open a file attached to the note",
    how: "Click it (⌥-click puts the caret in it)",
    scope: "pointer",
  },
  {
    id: "open-web-link",
    label: "Open a web link while writing",
    how: "⌘-click it",
    scope: "pointer",
  },
];

const byId = new Map(COMMANDS.map((command) => [command.id, command]));

export function commandById(id: string): Command {
  const command = byId.get(id);
  if (!command) throw new Error(`No command "${id}"`);
  return command;
}

export const keysOf = (id: string): string => commandById(id).keys?.join(" ") ?? "";

export const tipOf = (words: string, id: string): string =>
  keysOf(id) ? `${words}  ${keysOf(id)}` : words;

export function runCommand(id: string): void {
  void commandById(id).run?.(null);
}

export const chordsOf = (command: Command): Chord[] =>
  [...(command.keys ?? []), ...(command.alsoKeys ?? [])].flatMap(parseKeys);

export const applies = (command: Command, situation: Situation): boolean =>
  !!command.run &&
  scopeAllows(command.scope, situation, command.fullScreen) &&
  (command.when?.(situation) ?? true);

const bound = COMMANDS.filter((command) => command.run).map((command) => ({
  command,
  chords: chordsOf(command),
}));

export function findCommand(press: Press, situation: Situation, commands = bound): Command | null {
  for (const { command, chords } of commands) {
    if (
      chords.some((chord) => matches(chord, press, command.anyShift)) &&
      applies(command, situation)
    )
      return command;
  }
  return null;
}

export type ShortcutRow = string | { label: string; ids: string[] };

export const SHORTCUT_LIST: { group: string; rows: ShortcutRow[] }[] = [
  {
    group: "Search and commands",
    rows: ["palette", "palette-anywhere", "switch-board", "shortcuts"],
  },
  {
    group: "Moving around",
    rows: [
      "pan",
      "zoom",
      { label: "Zoom in and out", ids: ["zoom-in", "zoom-out"] },
      "zoom-100",
      "fit-all",
      "fit-selection",
    ],
  },
  {
    group: "Adding",
    rows: [
      "add-note",
      "add-card",
      "add-picture",
      "add-section",
      "add-whiteboard",
      "add-note-here",
      "add-here",
    ],
  },
  {
    group: "Cards",
    rows: [
      "open-card",
      "edit",
      "move-next",
      "stack",
      "stack-onto",
      "toggle-stack",
      "unstack",
      "select-more",
      "select-all",
      "duplicate",
      "copy-drag",
      "nudge",
      "snap",
      "move-freely",
      "drag-out",
      "copy",
      "paste",
      "delete",
      "wrap-in-section",
    ],
  },
  {
    group: "Boards and panels",
    rows: [
      { label: "Back and forward through boards", ids: ["back", "forward"] },
      "outline",
      "panel",
      "full-screen",
      { label: "Next and previous note", ids: ["next-note", "previous-note"] },
      { label: "Undo and redo", ids: ["undo", "redo"] },
      "escape",
    ],
  },
  {
    group: "A note’s versions",
    rows: [
      "versions",
      { label: "Older and newer version", ids: ["older-version", "newer-version"] },
      "make-head",
      "close-versions",
    ],
  },
  {
    group: "Writing a note",
    rows: [
      "format",
      "link",
      "blocks",
      "note-link",
      "open-attachment",
      "open-web-link",
      "filter-tag",
    ],
  },
];

export function shortcutRow(row: ShortcutRow): {
  label: string;
  keys: string | null;
  how: string | null;
} {
  const commands = typeof row === "string" ? [commandById(row)] : row.ids.map(commandById);
  const label = typeof row === "string" ? (commands[0]?.label ?? "") : row.label;
  const how = commands.find((command) => command.how)?.how ?? null;
  return { label, keys: how ? null : commands.map((command) => keysOf(command.id)).join(" "), how };
}
