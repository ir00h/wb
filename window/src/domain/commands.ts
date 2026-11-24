export type Situation =
  | "canvas"
  | "editing"
  | "pressing"
  | "panning"
  | "box"
  | "dragging"
  | "list"
  | "typing";

export const SITUATIONS: readonly Situation[] = [
  "canvas",
  "editing",
  "pressing",
  "panning",
  "box",
  "dragging",
  "list",
  "typing",
];

const KEY_NAMES = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Equal: "=",
  Minus: "-",
  NumpadAdd: "+",
  NumpadSubtract: "-",
  Digit0: "0",
  Numpad0: "0",
  Digit1: "1",
  Digit2: "2",
  KeyA: "A",
  Slash: "/",
  Space: "Space",
  Escape: "Esc",
} as const;

export type KeyCode = keyof typeof KEY_NAMES;

export type Shift = "up" | "down" | "either";

export type Chord = {
  readonly code: KeyCode;
  readonly mod: boolean;
  readonly shift: Shift;
  readonly alt?: true;
  readonly shown?: string;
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
  | "shortcuts"
  | "nudgeLeft"
  | "nudgeRight"
  | "nudgeUp"
  | "nudgeDown";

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

const withMod = (code: KeyCode, shift: Shift = "up"): Chord => ({ code, mod: true, shift });

const plain = (code: KeyCode, shift: Shift = "up", shown?: string): Chord =>
  shown === undefined ? { code, mod: false, shift } : { code, mod: false, shift, shown };

const withAlt = (code: KeyCode): Chord => ({ code, mod: false, shift: "either", alt: true });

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
    keys: [withMod("ArrowUp", "either")],
    alsoKeys: [withMod("Equal", "either"), withMod("NumpadAdd", "either")],
    situations: VIEWING,
    listed: true,
  },
  {
    id: "zoomOut",
    label: "Zoom out",
    keys: [withMod("ArrowDown")],
    alsoKeys: [withMod("Minus"), withMod("NumpadSubtract")],
    situations: VIEWING,
    listed: true,
  },
  {
    id: "actualSize",
    label: "Zoom to 100%",
    keys: [withMod("Digit0")],
    alsoKeys: [withMod("Numpad0")],
    situations: VIEWING,
    listed: true,
  },
  {
    id: "fitAll",
    label: "Fit everything",
    keys: [plain("Digit1", "down")],
    alsoKeys: [],
    situations: AT_REST,
    listed: true,
  },
  {
    id: "fitSelection",
    label: "Zoom to the selection",
    keys: [plain("Digit2", "down")],
    alsoKeys: [],
    situations: AT_REST,
    listed: true,
  },
  {
    id: "selectAll",
    label: "Select all",
    keys: [withMod("KeyA")],
    alsoKeys: [],
    situations: AT_REST,
    listed: true,
  },
  {
    id: "holdSpace",
    label: "Pan while held",
    keys: [plain("Space", "either")],
    alsoKeys: [],
    situations: ["canvas", "pressing", "panning"],
    listed: false,
    held: true,
  },
  {
    id: "escape",
    label: "Close the list or the editor, then clear the selection",
    keys: [plain("Escape", "either")],
    alsoKeys: [],
    situations: [...VIEWING, "list", "typing"],
    listed: true,
  },
  {
    id: "shortcuts",
    label: "This list of keys",
    keys: [plain("Slash", "down", "?")],
    alsoKeys: [],
    situations: [...AT_REST, "list"],
    listed: true,
  },
  {
    id: "nudgeLeft",
    label: "Move the selection left",
    keys: [withAlt("ArrowLeft")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nudgeRight",
    label: "Move the selection right",
    keys: [withAlt("ArrowRight")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nudgeUp",
    label: "Move the selection up",
    keys: [withAlt("ArrowUp")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
  },
  {
    id: "nudgeDown",
    label: "Move the selection down",
    keys: [withAlt("ArrowDown")],
    alsoKeys: [],
    situations: ["canvas"],
    listed: true,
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

export function matches(chord: Chord, code: string, mods: KeyMods): boolean {
  return (
    chord.code === code &&
    chord.mod === (mods.meta || mods.ctrl) &&
    (chord.alt === true) === mods.alt &&
    (chord.shift === "either" || (chord.shift === "down") === mods.shift)
  );
}

export function commandFor(code: string, mods: KeyMods, situation: Situation): CommandRow | null {
  return (
    COMMANDS.find(
      (row) =>
        row.situations.includes(situation) &&
        chordsOf(row).some((chord) => matches(chord, code, mods)),
    ) ?? null
  );
}

export function releasedBy(code: string): readonly CommandId[] {
  return COMMANDS.filter(
    (row) => row.held === true && chordsOf(row).some((chord) => chord.code === code),
  ).map((row) => row.id);
}

export function appliesIn(id: CommandId, situation: Situation): boolean {
  return commandRow(id).situations.includes(situation);
}

export function capsOf(chord: Chord): readonly string[] {
  if (chord.shown !== undefined) {
    return [chord.shown];
  }
  return [
    ...(chord.shift === "down" ? ["⇧"] : []),
    ...(chord.alt === true ? ["⌥"] : []),
    ...(chord.mod ? ["⌘"] : []),
    KEY_NAMES[chord.code],
  ];
}

export const shownKeys = (id: CommandId): readonly (readonly string[])[] =>
  commandRow(id).keys.map(capsOf);
