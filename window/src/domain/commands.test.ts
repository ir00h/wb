import { describe, expect, it } from "vitest";
import { noteId } from "./boards.fixture";
import {
  type Chord,
  COMMANDS,
  type CommandRow,
  capsOf,
  chordsOf,
  commandFor,
  type Held,
  matches,
  type Pressed,
  releasedBy,
  SITUATIONS,
  type Situation,
} from "./commands";
import {
  type Context,
  type Focus,
  type Input,
  type InputEvent,
  START,
  situationOf,
  step,
} from "./interaction";
import {
  everyKeyEvent,
  type KeyEvent,
  keyEvent,
  LAYOUTS,
  type Layout,
  POSITIONS,
  US,
} from "./keyboardLayouts.fixture";
import { selectionOf } from "./selection";
import { listedCommands, SHORTCUT_LIST, shownRow } from "./shortcuts";

const sameKey = (a: Chord, b: Chord): boolean =>
  a.by === "position"
    ? b.by === "position" && a.code === b.code
    : b.by === "character" && a.character === b.character;

const heldTogether = (a: Held, b: Held): boolean => a === "anything" || b === "anything" || a === b;

function overlap(a: Chord, b: Chord): boolean {
  return (
    sameKey(a, b) &&
    heldTogether(a.held, b.held) &&
    (a.shift === "either" || b.shift === "either" || a.shift === b.shift)
  );
}

function sharedKeys(rows: readonly CommandRow[]): string[] {
  const clashes: string[] = [];
  rows.forEach((first, index) => {
    for (const second of rows.slice(index + 1)) {
      const together = first.situations.filter((situation) =>
        second.situations.includes(situation),
      );
      for (const a of chordsOf(first)) {
        for (const b of chordsOf(second)) {
          if (together.length > 0 && overlap(a, b)) {
            clashes.push(
              `${first.id} and ${second.id} both answer ${capsOf(a).join("")} in ${together.join(", ")}`,
            );
          }
        }
      }
    }
  });
  return clashes;
}

const FOCUSES: readonly Focus[] = ["canvas", "control", "text"];

const plantList = noteId("n1");
const seeds = noteId("n2");

const CONTEXT: Context = {
  boardShown: true,
  viewport: { width: 800, height: 600 },
  bounds: { x: 0, y: 0, width: 1000, height: 500 },
  cards: [
    {
      note: plantList,
      section: null,
      rect: { x: 0, y: 0, width: 200, height: 100 },
      stored: null,
    },
    {
      note: seeds,
      section: null,
      rect: { x: 800, y: 400, width: 200, height: 100 },
      stored: null,
    },
  ],
  frames: [],
};

const zoomedWithOneSelected: Input = {
  ...START,
  view: { x: 30, y: 40, zoom: 0.5 },
  selection: selectionOf([plantList]),
};

const press = (x: number, y: number, shift = false): InputEvent => ({
  type: "pressed",
  at: { x, y },
  button: "primary",
  target: "empty",
  mods: { meta: false, ctrl: false, alt: false, shift },
  card: null,
});

const moved = (x: number, y: number): InputEvent => ({
  type: "moved",
  at: { x, y },
  buttons: ["primary"],
});

const after = (events: readonly InputEvent[]): Input =>
  events.reduce((input, event) => step(input, event, CONTEXT).state, zoomedWithOneSelected);

const STATES: Readonly<Record<string, Input>> = {
  resting: zoomedWithOneSelected,
  editing: { ...zoomedWithOneSelected, interaction: { kind: "editing", note: plantList } },
  pressing: step(zoomedWithOneSelected, press(500, 500), CONTEXT).state,
  panning: after([press(500, 500), moved(520, 530)]),
  box: after([press(500, 500, true), moved(520, 530)]),
  list: { ...zoomedWithOneSelected, list: true },
  spaceHeld: { ...zoomedWithOneSelected, space: true },
};

const byCharacterChord = (character: "?"): Chord => ({
  by: "character",
  character,
  held: "nothing",
  shift: "either",
});

const modifierCount = (event: KeyEvent): number =>
  [event.mods.meta, event.mods.ctrl, event.mods.alt, event.mods.shift].filter(Boolean).length;

function pressesOf(chord: Chord, layout = US): readonly KeyEvent[] {
  return everyKeyEvent(layout)
    .filter((event) => matches(chord, event))
    .slice()
    .sort((a, b) => modifierCount(a) - modifierCount(b));
}

function pressOf(chord: Chord): Pressed {
  const [first] = pressesOf(chord);
  if (first === undefined) {
    throw new Error(`no key of the US layout is ${capsOf(chord).join("")}`);
  }
  return first;
}

const answering = (
  event: Pressed,
  situation: Situation,
  rows: readonly CommandRow[] = COMMANDS,
): readonly CommandRow[] =>
  rows.filter(
    (row) =>
      row.situations.includes(situation) && chordsOf(row).some((chord) => matches(chord, event)),
  );

const named = (event: KeyEvent): string =>
  `${event.mods.ctrl ? "⌃" : ""}${event.mods.alt ? "⌥" : ""}${event.mods.shift ? "⇧" : ""}${event.mods.meta ? "⌘" : ""}${event.code} (${JSON.stringify(event.key)})`;

const NAMED_CAPS: Readonly<Record<string, string>> = {
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "←": "ArrowLeft",
  "→": "ArrowRight",
  Esc: "Escape",
  Space: "Space",
  Tab: "Tab",
};

function printedOn(layout: Layout, glyph: string): { code: string; shifted: boolean } | null {
  const named = NAMED_CAPS[glyph];
  if (named !== undefined) {
    return { code: named, shifted: false };
  }
  const legends = (layer: string) => Array.from(layer).map((key) => key.toUpperCase());
  const plain = legends(layout.layers.plain).indexOf(glyph);
  if (plain >= 0) {
    return { code: POSITIONS[plain] ?? "", shifted: false };
  }
  const shifted = legends(layout.layers.shift).indexOf(glyph);
  return shifted >= 0 ? { code: POSITIONS[shifted] ?? "", shifted: true } : null;
}

function labelPresses(layout: Layout, caps: readonly string[]): readonly KeyEvent[] {
  const glyph = caps[caps.length - 1] ?? "";
  const printed = printedOn(layout, glyph);
  if (printed === null) {
    return [];
  }
  const meta = caps.includes("⌘");
  const alt = caps.includes("⌥");
  const shiftShown = caps.includes("⇧");
  const shifts = shiftShown ? [true] : !printed.shifted ? [false] : meta ? [true, false] : [true];
  return shifts.map((shift) => keyEvent(layout, printed.code, { meta, ctrl: false, alt, shift }));
}

function layoutClashes(rows: readonly CommandRow[]): string[] {
  return LAYOUTS.flatMap((layout) =>
    everyKeyEvent(layout).flatMap((event) =>
      SITUATIONS.flatMap((situation) => {
        const found = answering(event, situation, rows);
        return found.length > 1
          ? [
              `${named(event)} on ${layout.name} in ${situation}: ${found.map((row) => row.id).join(", ")}`,
            ]
          : [];
      }),
    ),
  );
}

describe("the command table", () => {
  it("gives no key to two commands in any situation", () => {
    expect(sharedKeys(COMMANDS)).toEqual([]);
  });

  it("finds a key shared by two commands in a situation they share", () => {
    const zoomIn = COMMANDS.find((row) => row.id === "zoomIn");
    const selectAll = COMMANDS.find((row) => row.id === "selectAll");
    if (zoomIn === undefined || selectAll === undefined) {
      throw new Error("the table lost a row");
    }
    expect(sharedKeys([zoomIn, { ...selectAll, alsoKeys: zoomIn.keys }])).toEqual([
      "zoomIn and selectAll both answer ⌘↑ in canvas, editing",
    ]);
  });

  it("has a row for every key the window answers, in every state and focus", () => {
    const unlisted: string[] = [];
    for (const [name, input] of Object.entries(STATES)) {
      for (const focus of FOCUSES) {
        const situation = situationOf(input, focus, CONTEXT);
        for (const layout of LAYOUTS) {
          for (const event of everyKeyEvent(layout)) {
            const answered = step(
              input,
              { type: "keyDown", pressed: event, focus, repeat: false },
              CONTEXT,
            );
            const changed = answered.state !== input || answered.effects.length > 0;
            if (changed && commandFor(event, situation) === null) {
              unlisted.push(`${named(event)} on ${layout.name} in ${name}, focus ${focus}`);
            }
            const released = step(input, { type: "keyUp", pressed: event }, CONTEXT);
            if (released.state !== input && releasedBy(event).length === 0) {
              unlisted.push(`letting go of ${event.code} in ${name}`);
            }
          }
        }
      }
    }
    expect(unlisted).toEqual([]);
  });

  it("reaches every command on every layout by the key its label shows", () => {
    const missed: string[] = [];
    for (const layout of LAYOUTS) {
      for (const row of COMMANDS) {
        for (const chord of row.keys) {
          const caps = capsOf(chord);
          const presses = labelPresses(layout, caps);
          const reached = presses.filter((event) =>
            row.situations.every((situation) => commandFor(event, situation)?.id === row.id),
          );
          const elsewhere = presses.filter((event) =>
            row.situations.some((situation) => {
              const found = commandFor(event, situation);
              return found !== null && found.id !== row.id;
            }),
          );
          if (reached.length === 0 || elsewhere.length > 0) {
            missed.push(
              `${caps.join("")} on ${layout.name}: ${presses.map(named).join(", ")} ${reached.length === 0 ? `does not run ${row.id}` : `runs another command than ${row.id}`}`,
            );
          }
        }
      }
    }
    expect(missed).toEqual([]);
  });

  it("zooms in and out with the character keys of every layout", () => {
    const reached = LAYOUTS.map((layout) => ({
      layout: layout.name,
      zoomIn: everyKeyEvent(layout)
        .filter((event) => commandFor(event, "canvas")?.id === "zoomIn" && event.code !== "ArrowUp")
        .filter((event) => !event.mods.ctrl)
        .map(named),
      zoomOut: everyKeyEvent(layout)
        .filter(
          (event) => commandFor(event, "canvas")?.id === "zoomOut" && event.code !== "ArrowDown",
        )
        .filter((event) => !event.mods.ctrl)
        .map(named),
    }));
    expect(reached).toEqual([
      {
        layout: "US",
        zoomIn: ['⌘Equal ("=")', '⇧⌘Equal ("+")', '⌘NumpadAdd ("+")', '⇧⌘NumpadAdd ("+")'],
        zoomOut: ['⌘Minus ("-")', '⌘NumpadSubtract ("-")'],
      },
      {
        layout: "German",
        zoomIn: ['⌘BracketRight ("+")', '⌘NumpadAdd ("+")', '⇧⌘NumpadAdd ("+")'],
        zoomOut: ['⌘Slash ("-")', '⌘NumpadSubtract ("-")'],
      },
      {
        layout: "French",
        zoomIn: ['⌘Slash ("=")', '⇧⌘Slash ("+")', '⌘NumpadAdd ("+")', '⇧⌘NumpadAdd ("+")'],
        zoomOut: ['⌘Equal ("-")', '⌘NumpadSubtract ("-")'],
      },
      {
        layout: "Spanish",
        zoomIn: ['⌘Equal ("=")', '⇧⌘Equal ("+")', '⌘NumpadAdd ("+")', '⇧⌘NumpadAdd ("+")'],
        zoomOut: ['⌘Minus ("-")', '⌘NumpadSubtract ("-")'],
      },
      {
        layout: "Swedish",
        zoomIn: ['⇧⌘Digit0 ("=")', '⌘Minus ("+")', '⌘NumpadAdd ("+")', '⇧⌘NumpadAdd ("+")'],
        zoomOut: ['⌘Slash ("-")', '⌘NumpadSubtract ("-")'],
      },
    ]);
  });

  it("answers each key with ⇧ added as before, with the characters macOS types with ⌘ held", () => {
    const shifted = (command: boolean, code: string, key: string): Pressed => ({
      key,
      code,
      mods: { meta: command, ctrl: false, alt: false, shift: true },
    });
    const presses: readonly (readonly [string, Pressed])[] = [
      ["US", shifted(true, "ArrowUp", "ArrowUp")],
      ["US", shifted(true, "Equal", "=")],
      ["US", shifted(true, "NumpadAdd", "+")],
      ["US", shifted(true, "BracketRight", "]")],
      ["US", shifted(true, "ArrowDown", "ArrowDown")],
      ["US", shifted(true, "Minus", "-")],
      ["US", shifted(true, "NumpadSubtract", "-")],
      ["US", shifted(true, "Slash", "/")],
      ["US", shifted(true, "Digit0", "0")],
      ["US", shifted(true, "Numpad0", "0")],
      ["US", shifted(true, "KeyA", "a")],
      ["US", shifted(false, "Space", " ")],
      ["US", shifted(false, "Escape", "Escape")],
      ["US", shifted(false, "Tab", "Tab")],
      ["German", shifted(true, "ArrowUp", "ArrowUp")],
      ["German", shifted(true, "Equal", "`")],
      ["German", shifted(true, "NumpadAdd", "+")],
      ["German", shifted(true, "BracketRight", "*")],
      ["German", shifted(true, "ArrowDown", "ArrowDown")],
      ["German", shifted(true, "Minus", "/")],
      ["German", shifted(true, "NumpadSubtract", "-")],
      ["German", shifted(true, "Slash", "_")],
      ["German", shifted(true, "Digit0", "0")],
      ["German", shifted(true, "Numpad0", "0")],
      ["German", shifted(true, "KeyA", "a")],
      ["German", shifted(false, "Space", " ")],
      ["German", shifted(false, "Escape", "Escape")],
      ["German", shifted(false, "Tab", "Tab")],
    ];
    expect(
      presses.map(
        ([layout, pressed]) =>
          `${layout} ${named(pressed)}: ${commandFor(pressed, "canvas")?.id ?? "nothing"}`,
      ),
    ).toEqual([
      'US ⇧⌘ArrowUp ("ArrowUp"): zoomIn',
      'US ⇧⌘Equal ("="): zoomIn',
      'US ⇧⌘NumpadAdd ("+"): zoomIn',
      'US ⇧⌘BracketRight ("]"): nothing',
      'US ⇧⌘ArrowDown ("ArrowDown"): nothing',
      'US ⇧⌘Minus ("-"): nothing',
      'US ⇧⌘NumpadSubtract ("-"): nothing',
      'US ⇧⌘Slash ("/"): nothing',
      'US ⇧⌘Digit0 ("0"): nothing',
      'US ⇧⌘Numpad0 ("0"): nothing',
      'US ⇧⌘KeyA ("a"): nothing',
      'US ⇧Space (" "): holdSpace',
      'US ⇧Escape ("Escape"): escape',
      'US ⇧Tab ("Tab"): nothing',
      'German ⇧⌘ArrowUp ("ArrowUp"): zoomIn',
      'German ⇧⌘Equal ("`"): nothing',
      'German ⇧⌘NumpadAdd ("+"): zoomIn',
      'German ⇧⌘BracketRight ("*"): nothing',
      'German ⇧⌘ArrowDown ("ArrowDown"): nothing',
      'German ⇧⌘Minus ("/"): nothing',
      'German ⇧⌘NumpadSubtract ("-"): nothing',
      'German ⇧⌘Slash ("_"): nothing',
      'German ⇧⌘Digit0 ("0"): nothing',
      'German ⇧⌘Numpad0 ("0"): nothing',
      'German ⇧⌘KeyA ("a"): nothing',
      'German ⇧Space (" "): holdSpace',
      'German ⇧Escape ("Escape"): escape',
      'German ⇧Tab ("Tab"): nothing',
    ]);
  });

  it("answers each key of every layout with one command at most", () => {
    expect(layoutClashes(COMMANDS)).toEqual([]);
  });

  it("finds a key of a layout that reaches two commands", () => {
    const shiftMinus = {
      by: "position",
      code: "Minus",
      held: "nothing",
      shift: "down",
    } as unknown as Chord;
    const seeded = COMMANDS.map((row) =>
      row.id === "fitAll"
        ? {
            ...row,
            alsoKeys: [shiftMinus],
          }
        : row,
    );
    expect(layoutClashes(seeded)).toContain('⇧Minus ("?") on German in canvas: fitAll, shortcuts');
  });

  it("names every situation a row applies in, and every row applies somewhere", () => {
    for (const row of COMMANDS) {
      expect(row.situations.length).toBeGreaterThan(0);
      expect(row.situations.every((situation) => SITUATIONS.includes(situation))).toBe(true);
    }
  });
});

describe("the list of shortcuts", () => {
  it("shows every row marked as listed once, and no other", () => {
    const listed = listedCommands();
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(
      COMMANDS.filter((row) => row.listed)
        .map((row) => row.id)
        .sort(),
    );
  });

  it("runs the command of every key it shows, wherever that command applies", () => {
    const silent: string[] = [];
    for (const id of listedCommands()) {
      const row = COMMANDS.find((candidate) => candidate.id === id);
      for (const chord of row?.keys ?? []) {
        const pressed = pressOf(chord);
        for (const [name, input] of Object.entries(STATES)) {
          const situation = situationOf(input, "canvas", CONTEXT);
          if (!row?.situations.includes(situation)) {
            continue;
          }
          const found = commandFor(pressed, situation)?.id;
          const ran = step(
            input,
            { type: "keyDown", pressed: pressed, focus: "canvas", repeat: false },
            CONTEXT,
          );
          if (found !== id || (ran.state === input && ran.effects.length === 0)) {
            silent.push(`${capsOf(chord).join("")} did not run ${id} in ${name}`);
          }
        }
      }
    }
    expect(silent).toEqual([]);
  });

  it("words every row: keys as caps, gestures from the table of presses", () => {
    const rows = SHORTCUT_LIST.flatMap((group) => group.rows.map(shownRow));
    expect(rows).toContainEqual({
      label: "Zoom in and out",
      keys: [
        ["⌘", "↑"],
        ["⌘", "↓"],
      ],
      how: null,
    });
    expect(rows).toContainEqual({ label: "Fit everything", keys: [["⇧", "1"]], how: null });
    expect(rows).toContainEqual({ label: "This list of keys", keys: [["?"]], how: null });
    expect(rows).toContainEqual({
      label: "Pan",
      keys: [],
      how: "Drag empty space, Space-drag or right-drag",
    });
    expect(rows).toContainEqual({ label: "Select several", keys: [], how: "⇧-click or ⇧-drag" });
    for (const row of rows) {
      expect(row.how !== null || row.keys.length > 0).toBe(true);
    }
  });
});

describe("commands run from a button", () => {
  it("run as their key does, also while the editor has the focus", () => {
    const editing: Input = { ...STATES.editing } as Input;
    const byButton = step(editing, { type: "command", command: "zoomIn" }, CONTEXT).state;
    const byKey = step(
      editing,
      {
        type: "keyDown",
        pressed: keyEvent(US, "Equal", { meta: true, ctrl: false, alt: false, shift: false }),
        focus: "control",
        repeat: false,
      },
      CONTEXT,
    ).state;
    expect(byButton.view).toEqual(byKey.view);
    expect(byButton.interaction).toEqual(editing.interaction);
  });

  it("do nothing where their row does not apply", () => {
    const panning = STATES.panning as Input;
    expect(step(panning, { type: "command", command: "fitAll" }, CONTEXT).state).toBe(panning);
  });

  it("open the list and close it, and Escape closes it before anything else", () => {
    const opened = step(START, { type: "command", command: "shortcuts" }, CONTEXT).state;
    expect(opened.list).toBe(true);
    const escaped = step(
      { ...opened, selection: selectionOf([plantList]) },
      {
        type: "keyDown",
        pressed: keyEvent(US, "Escape", { meta: false, ctrl: false, alt: false, shift: false }),
        focus: "canvas",
        repeat: false,
      },
      CONTEXT,
    ).state;
    expect(escaped.list).toBe(false);
    expect(escaped.selection).toEqual(selectionOf([plantList]));
    expect(step(opened, { type: "command", command: "shortcuts" }, CONTEXT).state.list).toBe(false);
  });

  it("open and close only the list of keys while no board is shown", () => {
    const noBoard: Context = { ...CONTEXT, boardShown: false, bounds: null, cards: [] };
    const answered: string[] = [];
    for (const layout of LAYOUTS) {
      for (const event of everyKeyEvent(layout)) {
        for (const focus of ["canvas", "control"] as const) {
          const ran = step(
            START,
            { type: "keyDown", pressed: event, focus, repeat: false },
            noBoard,
          );
          if (ran.state !== START || ran.effects.length > 0) {
            answered.push(`${named(event)}: ${commandFor(event, "noBoard")?.id ?? "no row"}`);
          }
        }
      }
    }
    expect(new Set(answered.map((line) => line.split(": ")[1]))).toEqual(new Set(["shortcuts"]));
    const question = pressOf(byCharacterChord("?"));
    const opened = step(
      START,
      { type: "keyDown", pressed: question, focus: "canvas", repeat: false },
      noBoard,
    ).state;
    expect(opened.list).toBe(true);
    const escapeKey = keyEvent(US, "Escape", {
      meta: false,
      ctrl: false,
      alt: false,
      shift: false,
    });
    expect(
      step(opened, { type: "keyDown", pressed: escapeKey, focus: "canvas", repeat: false }, noBoard)
        .state.list,
    ).toBe(false);
    expect(
      step(opened, { type: "keyDown", pressed: question, focus: "canvas", repeat: false }, noBoard)
        .state.list,
    ).toBe(false);
  });

  it("move the focus within the open list with Tab and ⇧Tab, and leave Tab alone elsewhere", () => {
    const opened: Input = { ...zoomedWithOneSelected, list: true };
    const none = { meta: false, ctrl: false, alt: false, shift: false };
    const tab = (input: Input, shift: boolean) =>
      step(
        input,
        {
          type: "keyDown",
          pressed: keyEvent(US, "Tab", { ...none, shift }),
          focus: "control",
          repeat: false,
        },
        CONTEXT,
      );
    expect(tab(opened, false)).toEqual({
      state: opened,
      effects: [{ type: "moveFocus", backwards: false }],
    });
    expect(tab(opened, true).effects).toEqual([{ type: "moveFocus", backwards: true }]);
    expect(tab(zoomedWithOneSelected, false)).toEqual({
      state: zoomedWithOneSelected,
      effects: [],
    });
  });

  it("leave the canvas alone while the list is open", () => {
    const opened: Input = { ...zoomedWithOneSelected, list: true };
    for (const layout of LAYOUTS) {
      for (const event of everyKeyEvent(layout)) {
        if (commandFor(event, "list") === null) {
          expect(
            step(
              opened,
              { type: "keyDown", pressed: event, focus: "canvas", repeat: false },
              CONTEXT,
            ).state,
          ).toBe(opened);
        }
      }
    }
  });
});
