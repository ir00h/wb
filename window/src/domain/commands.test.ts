import { describe, expect, it } from "vitest";
import { noteId } from "./boards.fixture";
import {
  type Chord,
  COMMANDS,
  type CommandRow,
  capsOf,
  chordsOf,
  commandFor,
  type KeyMods,
  releasedBy,
  SITUATIONS,
} from "./commands";
import {
  type Context,
  type Focus,
  type Input,
  type InputEvent,
  type Mods,
  START,
  situationOf,
  step,
} from "./interaction";
import { selectionOf } from "./selection";
import { listedCommands, SHORTCUT_LIST, shownRow } from "./shortcuts";

type Files = {
  readdirSync(path: string, options: { readonly recursive: true }): string[];
  readFileSync(path: string, encoding: "utf8"): string;
};

const files = (
  globalThis as unknown as { process: { getBuiltinModule(name: "node:fs"): Files } }
).process.getBuiltinModule("node:fs");

const WINDOW_SOURCES = decodeURIComponent(new URL("..", import.meta.url).pathname);

const TABLE = "/src/domain/commands.ts";

function windowSources(): Readonly<Record<string, string>> {
  return Object.fromEntries(
    files
      .readdirSync(WINDOW_SOURCES, { recursive: true })
      .filter((path) => /\.tsx?$/.test(path))
      .map((path) => [`/src/${path}`, files.readFileSync(`${WINDOW_SOURCES}${path}`, "utf8")]),
  );
}

const KEY_CODE =
  /["'`](Key[A-Z]|Digit\d|Numpad\w+|Arrow(Up|Down|Left|Right)|Escape|Space|Enter|Tab|Backspace|Delete|Equal|Minus|Slash|Backslash|Bracket(Left|Right)|Comma|Period|Semicolon|Quote|Backquote|F\d+|Home|End|PageUp|PageDown)["'`]/;
const KEY_READ =
  /\.(key|code|keyCode|which)\s*(===|!==|==|!=)|switch\s*\(\s*[\w.]*\.(key|code)\s*\)/;

function keysBoundOutsideTheTable(sources: Readonly<Record<string, string>>): string[] {
  return Object.entries(sources)
    .filter(([path]) => path !== TABLE && !path.endsWith(".test.ts"))
    .flatMap(([path, text]) =>
      text
        .split("\n")
        .map((line, index) => ({ line, number: index + 1 }))
        .filter(({ line }) => KEY_CODE.test(line) || KEY_READ.test(line))
        .map(({ line, number }) => `${path.slice("/src/".length)}:${number}: ${line.trim()}`),
    );
}

function overlap(a: Chord, b: Chord): boolean {
  return (
    a.code === b.code &&
    a.mod === b.mod &&
    a.alt === b.alt &&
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

const ALL_CODES = [
  ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Key${letter}`),
  ...Array.from("0123456789", (digit) => `Digit${digit}`),
  ...Array.from("0123456789", (digit) => `Numpad${digit}`),
  ..."NumpadAdd NumpadSubtract NumpadEnter ArrowUp ArrowDown ArrowLeft ArrowRight Escape Space Enter Tab Backspace Delete Equal Minus Slash Backslash BracketLeft BracketRight Comma Period Semicolon Quote Backquote F1 Home End PageUp PageDown".split(
    " ",
  ),
];

const ALL_MODS: readonly Mods[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(
  (bits) => ({
    meta: (bits & 1) !== 0,
    ctrl: (bits & 2) !== 0,
    alt: (bits & 4) !== 0,
    shift: (bits & 8) !== 0,
  }),
);

const FOCUSES: readonly Focus[] = ["canvas", "control", "text"];

const plantList = noteId("n1");
const seeds = noteId("n2");

const CONTEXT: Context = {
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

const pressOf = (chord: Chord): { code: string; mods: KeyMods } => ({
  code: chord.code,
  mods: { meta: chord.mod, ctrl: false, alt: chord.alt === true, shift: chord.shift === "down" },
});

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
        const situation = situationOf(input, focus);
        for (const code of ALL_CODES) {
          for (const mods of ALL_MODS) {
            const answered = step(
              input,
              { type: "keyDown", code, mods, focus, repeat: false },
              CONTEXT,
            );
            const changed = answered.state !== input || answered.effects.length > 0;
            if (changed && commandFor(code, mods, situation) === null) {
              unlisted.push(`${code} ${JSON.stringify(mods)} in ${name}, focus ${focus}`);
            }
          }
          const released = step(input, { type: "keyUp", code }, CONTEXT);
          if (released.state !== input && releasedBy(code).length === 0) {
            unlisted.push(`letting go of ${code} in ${name}`);
          }
        }
      }
    }
    expect(unlisted).toEqual([]);
  });

  it("binds no key anywhere else in the window", () => {
    const sources = windowSources();
    expect(Object.keys(sources)).toContain(TABLE);
    expect(Object.keys(sources)).toContain("/src/ui/Canvas.tsx");
    expect(keysBoundOutsideTheTable(sources)).toEqual([]);
  });

  it("finds a key bound outside the table", () => {
    expect(
      keysBoundOutsideTheTable({
        "/src/ui/Card.tsx": 'if (event.key === "Escape") {\n  close();\n}',
        "/src/ui/Other.tsx": 'switch (event.code) {\n  case "KeyT":\n}',
        "/src/ui/Third.tsx": 'if (event.key === "t") {',
        "/src/ui/Fine.tsx": 'input({ type: "keyDown", code: event.code });',
      }),
    ).toEqual([
      'ui/Card.tsx:1: if (event.key === "Escape") {',
      "ui/Other.tsx:1: switch (event.code) {",
      'ui/Other.tsx:2: case "KeyT":',
      'ui/Third.tsx:1: if (event.key === "t") {',
    ]);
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
        const { code, mods } = pressOf(chord);
        for (const [name, input] of Object.entries(STATES)) {
          const situation = situationOf(input, "canvas");
          if (!row?.situations.includes(situation)) {
            continue;
          }
          const found = commandFor(code, mods, situation)?.id;
          const ran = step(
            input,
            { type: "keyDown", code, mods, focus: "canvas", repeat: false },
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
        code: "Equal",
        mods: { meta: true, ctrl: false, alt: false, shift: false },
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
        code: "Escape",
        mods: { meta: false, ctrl: false, alt: false, shift: false },
        focus: "canvas",
        repeat: false,
      },
      CONTEXT,
    ).state;
    expect(escaped.list).toBe(false);
    expect(escaped.selection).toEqual(selectionOf([plantList]));
    expect(step(opened, { type: "command", command: "shortcuts" }, CONTEXT).state.list).toBe(false);
  });

  it("leave the canvas alone while the list is open", () => {
    const opened: Input = { ...zoomedWithOneSelected, list: true };
    for (const code of ["Equal", "Digit0", "KeyA", "Space"]) {
      for (const mods of ALL_MODS) {
        if (commandFor(code, mods, "list") === null) {
          expect(
            step(opened, { type: "keyDown", code, mods, focus: "canvas", repeat: false }, CONTEXT)
              .state,
          ).toBe(opened);
        }
      }
    }
  });
});
