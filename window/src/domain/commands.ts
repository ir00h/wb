import { unreachable } from "./exhaustive";

export type Situation =
  | "canvas"
  | "editing"
  | "pressing"
  | "panning"
  | "box"
  | "dragging"
  | "list"
  | "typing"
  | "noBoard";

export const SITUATIONS: readonly Situation[] = [
  "canvas",
  "editing",
  "pressing",
  "panning",
  "box",
  "dragging",
  "list",
  "typing",
  "noBoard",
];

const POSITION_NAMES = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Digit0: "0",
  Numpad0: "0",
  Digit1: "1",
  Digit2: "2",
  Space: "Space",
  Escape: "Esc",
  Tab: "Tab",
} as const;

export type KeyCode = keyof typeof POSITION_NAMES;

export type Character = "?" | "+" | "-" | "=" | "a";

export type Shift = "up" | "down" | "either";

export type Held = "nothing" | "command" | "option" | "anything";

export type Chord =
  | {
      readonly by: "character";
      readonly character: Character;
      readonly held: Held;
      readonly shift: Shift;
    }
  | {
      readonly by: "position";
      readonly code: KeyCode;
      readonly held: Held;
      readonly shift: Shift;
    };

export type CommandId =
  | "zoomIn"
  | "zoomOut"
  | "actualSize"
  | "fitAll"
  | "fitSelection"
  | "selectAll"
  | "holdSpace"
  | "escape"
  | "leaveText"
  | "shortcuts"
  | "nudgeLeft"
  | "nudgeRight"
  | "nudgeUp"
  | "nudgeDown"
  | "nextInList"
  | "previousInList";

export type CommandRow = {
  readonly id: CommandId;
  readonly label: string;
  readonly keys: readonly Chord[];
  readonly alsoKeys: readonly Chord[];
  readonly situations: readonly Situation[];
  readonly listed: boolean;
  readonly held?: true;
};

export type KeyMods = {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
};

export type Pressed = {
  readonly key: string;
  readonly code: string;
  readonly mods: KeyMods;
};

export type KeyboardLike = {
  readonly key: string;
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
};

export function pressedOf(event: KeyboardLike): Pressed {
  return {
    key: event.key,
    code: event.code,
    mods: { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey },
  };
}

const byPosition = (code: KeyCode, held: Held, shift: Shift = "up"): Chord => ({
  by: "position",
  code,
  held,
  shift,
});

const byCharacter = (character: Character, held: Held, shift: Shift = "either"): Chord => ({
  by: "character",
  character,
  held,
  shift,
});

const VIEWING: readonly Situation[] = [
  "canvas",
  "editing",
  "pressing",
  "panning",
  "box",
  "dragging",
];
const AT_REST: readonly Situation[] = ["canvas", "editing"];

export const COMMANDS: readonly CommandRow[] = [
  {
    id: "zoomIn",
    label: "Zoom in",
    keys: [byPosition("ArrowUp", "command", "either")],
    alsoKeys: [byCharacter("+", "command"), byCharacter("=", "command")],
    situations: VIEWING,
    listed: true,
  },
  {
    id: "zoomOut",
    label: "Zoom out",
    keys: [byPosition("ArrowDown", "command")],
    alsoKeys: [byCharacter("-", "command", "up")],
    situations: VIEWING,
    listed: true,
  },
  {
    id: "actualSize",
    label: "Zoom to 100%",
    keys: [byPosition("Digit0", "command")],
    alsoKeys: [byPosition("Numpad0", "command")],
    situations: VIEWING,
    listed: true,
  },
  {
    id: "fitAll",
    label: "Fit everything",
    keys: [byPosition("Digit1", "nothing", "down")],
    alsoKeys: [],
    situations: AT_REST,
    listed: true,
  },
  {
    id: "fitSelection",
    label: "Zoom to the selection",
    keys: [byPosition("Digit2", "nothing", "down")],
    alsoKeys: [],
    situations: AT_REST,
    listed: true,
  },
  {
    id: "selectAll",
    label: "Select all",
    keys: [byCharacter("a", "command", "up")],
    alsoKeys: [],
    situations: AT_REST,
    listed: true,
  },
  {
    id: "holdSpace",
    label: "Pan while held",
    keys: [byPosition("Space", "nothing", "either")],
    alsoKeys: [],
    situations: ["canvas", "pressing", "panning"],
    listed: false,
    held: true,
  },
  {
    id: "escape",
    label: "Close the list or the editor, then clear the selection",
    keys: [byPosition("Escape", "nothing", "either")],
    alsoKeys: [],
    situations: [...VIEWING, "list"],
    listed: true,
  },
  {
    id: "leaveText",
    label: "Close the editor",
    keys: [byPosition("Escape", "anything", "either")],
    alsoKeys: [],
    situations: ["typing"],
    listed: false,
  },
  {
    id: "shortcuts",
    label: "This list of keys",
    keys: [byCharacter("?", "nothing")],
    alsoKeys: [],
    situations: [...AT_REST, "list", "noBoard"],
    listed: true,
  },
  {
    id: "nudgeLeft",
    label: "Move the selection left",
    keys: [byPosition("ArrowLeft", "option", "either")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nudgeRight",
    label: "Move the selection right",
    keys: [byPosition("ArrowRight", "option", "either")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nudgeUp",
    label: "Move the selection up",
    keys: [byPosition("ArrowUp", "option", "either")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nudgeDown",
    label: "Move the selection down",
    keys: [byPosition("ArrowDown", "option", "either")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nextInList",
    label: "The next control of the list",
    keys: [byPosition("Tab", "nothing")],
    alsoKeys: [],
    situations: ["list"],
    listed: false,
  },
  {
    id: "previousInList",
    label: "The control before in the list",
    keys: [byPosition("Tab", "nothing", "down")],
    alsoKeys: [],
    situations: ["list"],
    listed: false,
  },
];

const BY_ID: ReadonlyMap<CommandId, CommandRow> = new Map(COMMANDS.map((row) => [row.id, row]));

export function commandRow(id: CommandId): CommandRow {
  const row = BY_ID.get(id);
  if (row === undefined) {
    throw new Error(`the command table has no row ${id}`);
  }
  return row;
}

export const chordsOf = (row: CommandRow): readonly Chord[] => [...row.keys, ...row.alsoKeys];

function holds(held: Held, mods: KeyMods): boolean {
  switch (held) {
    case "nothing":
      return !mods.meta && !mods.ctrl && !mods.alt;
    case "command":
      return (mods.meta || mods.ctrl) && !mods.alt;
    case "option":
      return mods.alt && !mods.meta && !mods.ctrl;
    case "anything":
      return true;
    default:
      return unreachable(held);
  }
}

function sameKey(chord: Chord, pressed: Pressed): boolean {
  return chord.by === "position"
    ? chord.code === pressed.code
    : chord.character === pressed.key.toLowerCase();
}

export function matches(chord: Chord, pressed: Pressed): boolean {
  return (
    sameKey(chord, pressed) &&
    holds(chord.held, pressed.mods) &&
    (chord.shift === "either" || (chord.shift === "down") === pressed.mods.shift)
  );
}

export function commandFor(pressed: Pressed, situation: Situation): CommandRow | null {
  return (
    COMMANDS.find(
      (row) =>
        row.situations.includes(situation) &&
        chordsOf(row).some((chord) => matches(chord, pressed)),
    ) ?? null
  );
}

export function releasedBy(pressed: Pressed): readonly CommandId[] {
  return COMMANDS.filter(
    (row) =>
      row.held === true &&
      chordsOf(row).some((chord) => chord.by === "position" && chord.code === pressed.code),
  ).map((row) => row.id);
}

export function appliesIn(id: CommandId, situation: Situation): boolean {
  return commandRow(id).situations.includes(situation);
}

export function capsOf(chord: Chord): readonly string[] {
  return [
    ...(chord.shift === "down" ? ["⇧"] : []),
    ...(chord.held === "option" ? ["⌥"] : []),
    ...(chord.held === "command" ? ["⌘"] : []),
    chord.by === "position" ? POSITION_NAMES[chord.code] : chord.character.toUpperCase(),
  ];
}

export const shownKeys = (id: CommandId): readonly (readonly string[])[] =>
  commandRow(id).keys.map(capsOf);
