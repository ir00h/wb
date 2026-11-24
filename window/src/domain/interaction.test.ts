import { describe, expect, it } from "vitest";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import { noteId, section, sectionId } from "./boards.fixture";
import {
  type Button,
  type Context,
  draggedBy,
  type Focus,
  IDLE,
  type Input,
  type InputEvent,
  type Interaction,
  type InteractionEffect,
  type Mods,
  START,
  step,
  type Target,
} from "./interaction";
import { keyEvent, US } from "./keyboardLayouts.fixture";
import type { CardPlacement, FramePlacement } from "./layout";
import { type Selection, selectedIn, selectionOf } from "./selection";
import { DEFAULT_VIEW, fitView, MAX_ZOOM, MIN_ZOOM, type Point, toWorld, type View } from "./view";

const plantList = noteId("n1");
const seeds = noteId("n2");
const NONE: Mods = { meta: false, ctrl: false, alt: false, shift: false };
const CMD: Mods = { ...NONE, meta: true };
const SHIFT: Mods = { ...NONE, shift: true };
const CONTEXT: Context = {
  boardShown: true,
  viewport: { width: 800, height: 600 },
  bounds: { x: 40, y: 44, width: 1360, height: 960 },
  cards: [],
  frames: [],
};

const at = (x: number, y: number): Point => ({ x, y });

function run(events: readonly InputEvent[], from: Input = START): Input {
  return events.reduce((input, event) => step(input, event, CONTEXT).state, from);
}

const press = (
  x: number,
  y: number,
  button: Button = "primary",
  target: Target = "empty",
  mods: Mods = NONE,
  card: NoteId | null = null,
): InputEvent => ({ type: "pressed", at: at(x, y), button, target, mods, card });
const move = (x: number, y: number, buttons: readonly Button[] = ["primary"]): InputEvent => ({
  type: "moved",
  at: at(x, y),
  buttons,
});
const lift = (x: number, y: number): InputEvent => move(x, y, []);
const key = (
  code: string,
  mods: Mods = NONE,
  focus: Focus = "canvas",
  repeat = false,
): InputEvent => ({ type: "keyDown", pressed: keyEvent(US, code, mods), focus, repeat });

const pressing = run([press(100, 100)]);
const panning = run([press(100, 100), move(130, 90)]);
const editing = run([{ type: "doubleClicked", note: plantList }]);
const spaceHeld = run([key("Space")]);

describe("a press", () => {
  it.each<[string, Input, InputEvent, Interaction["kind"]]>([
    ["primary on empty space", START, press(10, 10), "pressing"],
    ["secondary on a card", START, press(10, 10, "secondary", "card"), "pressing"],
    ["secondary on a control", START, press(10, 10, "secondary", "control"), "pressing"],
    ["primary on a card with Space held", spaceHeld, press(10, 10, "primary", "card"), "pressing"],
    ["primary on a card", START, press(10, 10, "primary", "card"), "pressing"],
    ["primary on the card being edited", START, press(10, 10, "primary", "editingCard"), "idle"],
    ["primary on a control", START, press(10, 10, "primary", "control"), "idle"],
    ["primary on a canvas tool", START, press(10, 10, "primary", "tool"), "idle"],
    ["secondary on a canvas tool", START, press(10, 10, "secondary", "tool"), "idle"],
    ["the middle button on empty space", START, press(10, 10, "other"), "idle"],
    [
      "shift and primary on empty space",
      START,
      press(10, 10, "primary", "empty", SHIFT),
      "pressing",
    ],
    ["a second button during a pan", panning, press(10, 10, "secondary"), "panning"],
  ])("%s", (_name, from, event, kind) => {
    expect(step(from, event, CONTEXT).state.interaction.kind).toBe(kind);
  });

  it("becomes a pan only after the pointer moved 4 pixels", () => {
    expect(run([press(100, 100), move(103, 100)]).interaction.kind).toBe("pressing");
    expect(run([press(100, 100), move(104, 100)]).interaction.kind).toBe("panning");
  });

  it.each<[string, Input, Button, Target]>([
    ["the right button in the text", editing, "secondary", "text"],
    ["the right button on the card being edited", editing, "secondary", "editingCard"],
    ["the middle button in the text", editing, "other", "text"],
    ["the primary button in the text", editing, "primary", "text"],
    [
      "the primary button in the text with Space held",
      run([key("Space")], editing),
      "primary",
      "text",
    ],
  ])("inside the editor leaves the editor open: %s", (_name, from, button, target) => {
    const pressed = step(from, press(10, 10, button, target), CONTEXT);
    expect(pressed.state).toBe(from);
    expect(pressed.effects).toEqual([]);
  });

  it("on empty space closes the editor and starts a pan", () => {
    const pressed = step(editing, press(10, 10), CONTEXT);
    expect(pressed.state.interaction.kind).toBe("pressing");
    expect(pressed.effects).toEqual([{ type: "editorClosed", note: plantList }]);
  });
});

describe("a pan", () => {
  it("moves the view by the distance dragged, the first 4 pixels included", () => {
    const view = run([press(100, 100), move(130, 90), move(160, 140)]).view;
    expect(view).toEqual({ x: 60, y: 40, zoom: 1 });
  });

  it("moves the view by the screen distance at any zoom", () => {
    const zoomed = run([key("Equal", CMD), key("Equal", CMD)]);
    const view = run([press(100, 100), move(150, 100)], zoomed).view;
    expect(view.x - zoomed.view.x).toBe(50);
    expect(view.zoom).toBe(zoomed.view.zoom);
  });

  it("pans with Space held and the right button on a card", () => {
    expect(run([press(0, 0, "primary", "card"), move(40, 0)], spaceHeld).view.x).toBe(40);
    expect(run([press(0, 0, "secondary", "card", NONE), move(0, 40, ["secondary"])]).view.y).toBe(
      40,
    );
  });

  it.each<[string, InputEvent]>([
    ["the button is up", lift(140, 90)],
    ["only another button is held", move(140, 90, ["secondary"])],
    ["the pointer is cancelled", { type: "cancelled" }],
    ["Escape is pressed in the editor", key("Escape", NONE, "text")],
    ["Escape is pressed on the canvas", key("Escape")],
    ["the window loses focus", { type: "blur" }],
    ["the board is replaced", { type: "boardReplaced", view: DEFAULT_VIEW }],
  ])("ends once when %s", (_name, event) => {
    for (const from of [pressing, panning]) {
      const ended = step(from, event, CONTEXT);
      expect(ended.state.interaction).toEqual(IDLE);
      expect(ended.effects).toEqual([]);
      const again = step(ended.state, event, CONTEXT);
      expect(again.state.interaction).toEqual(IDLE);
      expect(again.effects).toEqual([]);
      expect(run([move(400, 400)], ended.state).view).toEqual(ended.state.view);
    }
  });

  it("keeps the view where the hand let go", () => {
    expect(run([press(100, 100), move(130, 90), lift(130, 90)]).view).toEqual({
      x: 30,
      y: -10,
      zoom: 1,
    });
  });

  it("resets the view when the board is replaced", () => {
    expect(run([{ type: "boardReplaced", view: DEFAULT_VIEW }], panning).view).toEqual(START.view);
  });
});

describe("no state stays in a drag after the button is up", () => {
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const buttons: readonly (readonly Button[])[] = [
    [],
    ["primary"],
    ["secondary"],
    ["primary", "secondary"],
  ];
  const targets: readonly Target[] = ["empty", "card", "editingCard", "control", "text"];

  it("holds for 2,000 random sequences of presses, moves, keys and ends", () => {
    for (let round = 0; round < 2_000; round += 1) {
      const next = random(round + 1);
      const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
      let input = START;
      for (let index = 0; index < 30; index += 1) {
        const x = Math.round(next() * 800);
        const y = Math.round(next() * 600);
        const event = pick<InputEvent>([
          press(x, y, pick<Button>(["primary", "secondary", "other"]), pick(targets)),
          move(x, y, pick(buttons)),
          {
            type: "scrolled",
            at: at(x, y),
            dx: 3,
            dy: -5,
            mods: pick([NONE, CMD]),
            target: pick(targets),
          },
          key(pick(["Space", "Escape", "Equal", "Digit0"]), pick([NONE, CMD])),
          { type: "keyUp", pressed: keyEvent(US, "Space", NONE) },
          { type: "doubleClicked", note: plantList },
          { type: "blur" },
          { type: "cancelled" },
        ]);
        input = step(input, event, CONTEXT).state;
        const state = input.interaction;
        if (
          event.type === "moved" &&
          (state.kind === "pressing" || state.kind === "panning" || state.kind === "marquee")
        ) {
          expect(event.buttons).toContain(state.button);
        }
      }
    }
  });
});

describe("scrolling, and pinching as a ⌃-scroll", () => {
  it("scrolling pans by the scroll distance", () => {
    const scrolled = run([
      { type: "scrolled", at: at(10, 10), dx: 12, dy: 720, mods: NONE, target: "card" },
    ]);
    expect(scrolled.view).toEqual({ x: -12, y: -720, zoom: 1 });
  });

  it.each<Target>(["control", "card", "editingCard", "empty"])(
    "scrolling over %s pans and ⌘-scrolling zooms",
    (target) => {
      const scrolled = run([
        { type: "scrolled", at: at(10, 10), dx: 0, dy: 720, mods: NONE, target },
      ]);
      expect(scrolled.view).toEqual({ x: 0, y: -720, zoom: 1 });
      const zoomed = run([{ type: "scrolled", at: at(10, 10), dx: 0, dy: -50, mods: CMD, target }]);
      expect(zoomed.view.zoom).toBeCloseTo(Math.exp(0.5), 10);
    },
  );

  it("scrolling over a text area leaves the view to the text", () => {
    for (const mods of [NONE, CMD]) {
      const scrolled = run([
        { type: "scrolled", at: at(10, 10), dx: 0, dy: 720, mods, target: "text" },
      ]);
      expect(scrolled.view).toBe(START.view);
    }
  });

  it("⌘-scrolling zooms by e to the power of a hundredth of the scroll", () => {
    const zoomed = run([
      { type: "scrolled", at: at(0, 0), dx: 0, dy: -50, mods: CMD, target: "empty" },
    ]);
    expect(zoomed.view.zoom).toBeCloseTo(Math.exp(0.5), 10);
  });

  const views: readonly View[] = [
    { x: 0, y: 0, zoom: 1 },
    { x: -340, y: 210, zoom: 0.3 },
    { x: 1200, y: -800, zoom: 2.2 },
    { x: 15, y: 15, zoom: MIN_ZOOM },
  ];
  const points: readonly Point[] = [at(0, 0), at(400, 300), at(799, 12), at(37, 590)];
  const factors: readonly number[] = [0.5, 0.8, 1.25, 3, 100, 0.001];

  it("keeps the world point under the pointer in place, also at the zoom limits", () => {
    for (const view of views) {
      for (const point of points) {
        for (const factor of factors) {
          const from = { ...START, view };
          for (const mods of [{ ...NONE, ctrl: true }, CMD]) {
            const event: InputEvent = {
              type: "scrolled",
              at: point,
              dx: 0,
              dy: -Math.log(factor) * 100,
              mods,
              target: "empty",
            };
            const after = step(from, event, CONTEXT).state.view;
            const before = toWorld(view, point);
            const now = toWorld(after, point);
            expect(now.x).toBeCloseTo(before.x, 6);
            expect(now.y).toBeCloseTo(before.y, 6);
            expect(after.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
            expect(after.zoom).toBeLessThanOrEqual(MAX_ZOOM);
          }
        }
      }
    }
  });
});

describe("keys", () => {
  it.each<[string, InputEvent, View]>([
    [
      "⌘= zooms in by a quarter about the middle",
      key("Equal", CMD),
      { x: -100, y: -75, zoom: 1.25 },
    ],
    ["⌘+ zooms in", key("Equal", { ...CMD, shift: true }), { x: -100, y: -75, zoom: 1.25 }],
    ["⌘↑ zooms in", key("ArrowUp", CMD), { x: -100, y: -75, zoom: 1.25 }],
    ["⌃= zooms in", key("Equal", { ...NONE, ctrl: true }), { x: -100, y: -75, zoom: 1.25 }],
    ["⌘- zooms out to four fifths", key("Minus", CMD), { x: 80, y: 60, zoom: 0.8 }],
    ["⌘↓ zooms out", key("ArrowDown", CMD), { x: 80, y: 60, zoom: 0.8 }],
    ["= alone does nothing", key("Equal"), START.view],
    ["⌥⌘= does nothing", key("Equal", { ...CMD, alt: true }), START.view],
  ])("%s", (_name, event, view) => {
    const after = run([event]).view;
    expect(after.zoom).toBeCloseTo(view.zoom, 10);
    expect(after.x).toBeCloseTo(view.x, 10);
    expect(after.y).toBeCloseTo(view.y, 10);
  });

  it("zoom stops at 4% and at 250%", () => {
    expect(run(Array(40).fill(key("Equal", CMD))).view.zoom).toBe(MAX_ZOOM);
    expect(run(Array(40).fill(key("Minus", CMD))).view.zoom).toBe(MIN_ZOOM);
  });

  it("⌘0 goes to 100% and keeps the middle of the view where it is", () => {
    const zoomed = run([key("Equal", CMD), press(0, 0), move(70, 30), lift(70, 30)]);
    const actual = run([key("Digit0", CMD)], zoomed).view;
    expect(actual.zoom).toBe(1);
    const middle = at(400, 300);
    expect(toWorld(actual, middle).x).toBeCloseTo(toWorld(zoomed.view, middle).x, 10);
    expect(toWorld(actual, middle).y).toBeCloseTo(toWorld(zoomed.view, middle).y, 10);
  });

  it("⇧1 fits the whole board with a margin of 120, centred, and glides there", () => {
    const fitted = step(START, key("Digit1", SHIFT), CONTEXT);
    const zoom = (800 - 120) / 1360;
    expect(fitted.state.view.zoom).toBeCloseTo(zoom, 10);
    expect(fitted.state.view.x).toBeCloseTo(400 - (40 + 680) * zoom, 10);
    expect(fitted.state.view.y).toBeCloseTo(300 - (44 + 480) * zoom, 10);
    expect(fitted.effects).toEqual([{ type: "glide" }]);
  });

  it("⇧1 never fits above 100% and does nothing on an empty board", () => {
    const small = { ...CONTEXT, bounds: { x: 0, y: 0, width: 100, height: 100 } };
    expect(step(START, key("Digit1", SHIFT), small).state.view.zoom).toBe(1);
    const empty = { ...CONTEXT, bounds: null };
    expect(step(START, key("Digit1", SHIFT), empty).state).toBe(START);
  });

  it("does nothing while typing in the editor but close it with Escape", () => {
    const stayedOpen = [
      NONE,
      SHIFT,
      CMD,
      { ...NONE, alt: true },
      { ...NONE, ctrl: true },
      { ...CMD, shift: true },
      { ...SHIFT, alt: true },
    ]
      .filter(
        (mods) => step(editing, key("Escape", mods, "text"), CONTEXT).state.interaction !== IDLE,
      )
      .map((mods) => JSON.stringify(mods));
    expect(stayedOpen).toEqual([]);
    for (const code of [
      "Equal",
      "Minus",
      "Digit0",
      "Digit1",
      "Space",
      "ArrowUp",
      "KeyA",
      "Slash",
    ]) {
      for (const mods of [NONE, CMD, SHIFT]) {
        expect(step(editing, key(code, mods, "text"), CONTEXT).state).toBe(editing);
      }
    }
  });

  it("Space is held until it is let go or the window loses focus", () => {
    expect(spaceHeld.space).toBe(true);
    expect(run([{ type: "keyUp", pressed: keyEvent(US, "Space", NONE) }], spaceHeld).space).toBe(
      false,
    );
    expect(run([{ type: "blur" }], spaceHeld).space).toBe(false);
    expect(run([key("Space")], editing).space).toBe(false);
  });

  it("Space is held only by its first press, and not while a button or link has the focus", () => {
    expect(run([key("Space", NONE, "canvas", true)]).space).toBe(false);
    expect(run([key("Space", NONE, "control")]).space).toBe(false);
    expect(run([key("Space", NONE, "control"), key("Space", NONE, "canvas", true)]).space).toBe(
      false,
    );
    expect(run([key("Space"), key("Space", NONE, "canvas", true)]).space).toBe(true);
  });

  it("zoom keys work while a button has the focus", () => {
    expect(run([key("Equal", CMD, "control")]).view.zoom).toBe(1.25);
  });
});

describe("editing", () => {
  it("opens the editor of the card that was double clicked", () => {
    expect(step(START, { type: "doubleClicked", note: plantList }, CONTEXT)).toEqual({
      state: { ...START, interaction: { kind: "editing", note: plantList } },
      effects: [{ type: "editorOpened", note: plantList }],
    });
  });

  it.each<InputEvent>([
    key("Escape", NONE, "text"),
    { type: "blur" },
    { type: "boardReplaced", view: DEFAULT_VIEW },
    { type: "noteRemoved", note: plantList },
    { type: "editorBlurred", note: plantList },
  ])("leaves editing on $type", (event) => {
    const left = step(editing, event, CONTEXT);
    expect(left.state.interaction).toEqual(IDLE);
    expect(left.effects).toEqual([{ type: "editorClosed", note: plantList }]);
  });

  it("closes one editor before it opens another", () => {
    expect(step(editing, { type: "doubleClicked", note: seeds }, CONTEXT).effects).toEqual([
      { type: "editorClosed", note: plantList },
      { type: "editorOpened", note: seeds },
    ]);
  });

  it("ignores the removal or blur of a note it is not editing", () => {
    expect(step(editing, { type: "noteRemoved", note: noteId("n2") }, CONTEXT).state).toBe(editing);
    expect(step(editing, { type: "editorBlurred", note: noteId("n2") }, CONTEXT).state).toBe(
      editing,
    );
  });

  it("a click on another card while editing closes the editor and selects that card", () => {
    const pressed = step(editing, press(10, 10, "primary", "card", NONE, seeds), CONTEXT);
    expect(pressed.effects).toEqual([{ type: "editorClosed", note: plantList }]);
    const clicked = step(pressed.state, lift(10, 10), CONTEXT).state;
    expect(clicked.interaction).toEqual(IDLE);
    expect(selectedIn(clicked.selection, [plantList, seeds])).toEqual([seeds]);
  });
});

describe("selection", () => {
  const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(noteId) as [
    NoteId,
    NoteId,
    NoteId,
    NoteId,
    NoteId,
  ];
  const ALL = [a, b, c, d, e];
  const card = (note: NoteId, x: number): CardPlacement => ({
    note,
    section: null,
    rect: { x, y: 0, width: 236, height: 100 },
    stored: null,
  });
  const BOARD: Context = {
    ...CONTEXT,
    cards: [card(a, 0), card(b, 250), card(c, 500), card(d, 750), card(e, 1000)],
  };
  const selected = (...notes: readonly NoteId[]): Input => ({
    ...START,
    selection: selectionOf(notes),
  });
  const shown = (selection: Selection, context: Context = BOARD) =>
    selectedIn(
      selection,
      context.cards.map((placement) => placement.note),
    );
  const centre = (note: NoteId): Point => {
    const rect = BOARD.cards.find((placement) => placement.note === note)?.rect;
    if (rect === undefined) {
      throw new Error(`no card ${note}`);
    }
    return at(rect.x + rect.width / 2, rect.y + rect.height / 2);
  };
  const click = (note: NoteId, mods: Mods = NONE): readonly InputEvent[] => {
    const point = centre(note);
    return [press(point.x, point.y, "primary", "card", mods, note), lift(point.x, point.y)];
  };
  const box = (
    from: Point,
    to: readonly Point[],
    mods: Mods = SHIFT,
    end: InputEvent | null = lift(0, 0),
  ): readonly InputEvent[] => [
    press(from.x, from.y, "primary", "empty", mods),
    ...to.map((point) => move(point.x, point.y)),
    ...(end === null ? [] : [end]),
  ];
  const walk = (from: Input, events: readonly InputEvent[], context: Context = BOARD): Input =>
    events.reduce((input, event) => step(input, event, context).state, from);
  const acrossBCD = [at(500, 55), at(760, 60)];

  it.each<[string, Input, readonly InputEvent[], readonly NoteId[]]>([
    ["a click selects one card and clears the rest", selected(a, b), click(c), [c]],
    ["a click on the one selected card keeps it", selected(c), click(c), [c]],
    ["a ⇧-click adds a card", selected(a), click(b, SHIFT), [a, b]],
    ["a ⇧-click takes a selected card out", selected(a, b), click(a, SHIFT), [b]],
    ["a box selects exactly the cards it touches", START, box(at(240, 50), acrossBCD), [b, c, d]],
    [
      "a box with ⇧ adds to what was selected",
      selected(a),
      box(at(240, 50), acrossBCD),
      [a, b, c, d],
    ],
    [
      "a box drawn back lets go of the cards it no longer touches",
      START,
      box(at(240, 50), [...acrossBCD, at(400, 60)]),
      [b],
    ],
    [
      "a box keeps the cards it touched while drawn, before letting go",
      START,
      box(at(240, 50), acrossBCD, SHIFT, null),
      [b, c, d],
    ],
    [
      "a box drawn up and to the left selects the same cards",
      START,
      box(at(760, 60), [at(500, 55), at(240, 50)]),
      [b, c, d],
    ],
    [
      "a box at 50% touches the cards under it on screen",
      { ...START, view: { x: 0, y: 0, zoom: 0.5 } },
      box(at(120, 10), [at(380, 30)]),
      [b, c, d],
    ],
    ["a box between cards touches none", selected(a), box(at(240, 10), [at(246, 90)]), [a]],
    ["Escape clears", selected(a, b), [key("Escape")], []],
    [
      "Escape while a box is drawn clears",
      selected(a),
      box(at(240, 50), acrossBCD, SHIFT, key("Escape")),
      [],
    ],
    [
      "a cancelled pointer puts back what was selected before the box",
      selected(a),
      box(at(240, 50), acrossBCD, SHIFT, { type: "cancelled" }),
      [a],
    ],
    [
      "a lost window focus puts back what was selected before the box",
      selected(a),
      box(at(240, 50), acrossBCD, SHIFT, { type: "blur" }),
      [a],
    ],
    ["a click on empty space clears", selected(a, b), [press(600, 400), lift(600, 400)], []],
    [
      "a click on a section title keeps",
      selected(a, b),
      [press(300, 200, "primary", "sectionTitle"), lift(300, 200)],
      [a, b],
    ],
    [
      "a drag on a section title pans and keeps",
      selected(a, b),
      [press(300, 200, "primary", "sectionTitle"), move(350, 200), lift(350, 200)],
      [a, b],
    ],
    [
      "a ⇧-drag from a section title draws a box",
      selected(a),
      [press(240, 50, "primary", "sectionTitle", SHIFT), ...acrossBCD.map((p) => move(p.x, p.y))],
      [a, b, c, d],
    ],
    [
      "a click on the selection bar keeps",
      selected(a, b),
      [press(400, 20, "primary", "tool"), lift(400, 20)],
      [a, b],
    ],
    ["a ⇧-click on empty space keeps", selected(a, b), box(at(600, 400), [], SHIFT), [a, b]],
    [
      "a drag on empty space pans and keeps",
      selected(a, b),
      [press(600, 400), move(650, 400), lift(650, 400)],
      [a, b],
    ],
    [
      "a right click on empty space keeps",
      selected(a, b),
      [press(600, 400, "secondary"), move(600, 400, [])],
      [a, b],
    ],
    [
      "a drag that starts on a card selects nothing",
      selected(a),
      [press(625, 50, "primary", "card", NONE, c), move(700, 80), lift(700, 80)],
      [a],
    ],
    ["⌘A selects every card", selected(a), [key("KeyA", CMD)], ALL],
    [
      "a replaced board clears",
      selected(a, b),
      [{ type: "boardReplaced", view: DEFAULT_VIEW }],
      [],
    ],
    ["a note removed from outside leaves", selected(a, b), [{ type: "noteRemoved", note: a }], [b]],
    [
      "a double click selects that card alone",
      selected(a, b),
      [...click(c), ...click(c), { type: "doubleClicked", note: c }],
      [c],
    ],
  ])("%s", (_name, from, events, expected) => {
    expect(shown(walk(from, events).selection)).toEqual(expected);
  });

  it("a replaced board clears the selection even when the new board has the same ids", () => {
    const replaced = walk(selected(a, b), [{ type: "boardReplaced", view: DEFAULT_VIEW }]);
    expect(shown(replaced.selection)).toEqual([]);
  });

  it("never counts a card the board no longer has", () => {
    const all = walk(START, [key("KeyA", CMD)]);
    const without = { ...BOARD, cards: BOARD.cards.filter((placement) => placement.note !== c) };
    expect(shown(all.selection, without)).toEqual([a, b, d, e]);
  });

  it("does not select a removed note that comes back under the same id", () => {
    const removed = walk(selected(a), [{ type: "noteRemoved", note: a }]);
    expect(shown(removed.selection)).toEqual([]);
  });

  it.each<[string, readonly InputEvent[]]>([
    ["drawn on", [move(770, 60), lift(0, 0)]],
    ["cancelled", [{ type: "cancelled" }]],
    ["ended by a lost window focus", [{ type: "blur" }]],
  ])(
    "does not select again a note removed while a box is held when the box is %s",
    (_name, end) => {
      const held = walk(selected(a), box(at(240, 50), acrossBCD, SHIFT, null));
      const removed = walk(held, [{ type: "noteRemoved", note: a }]);
      expect(shown(removed.selection)).toEqual([b, c, d]);
      expect(shown(walk(removed, end).selection)).toEqual(
        end[0]?.type === "moved" ? [b, c, d] : [],
      );
    },
  );

  it("starts a box from what is selected among the cards shown", () => {
    const stale = selected(noteId("gone"), a);
    const drawing = walk(stale, box(at(240, 50), acrossBCD, SHIFT, null)).interaction;
    expect(drawing.kind === "marquee" ? drawing.base : null).toEqual([a]);
  });

  it("draws the box from the press to the pointer, in canvas coordinates", () => {
    const drawing = walk(START, box(at(760, 60), [at(240, 50)], SHIFT, null)).interaction;
    expect(drawing).toMatchObject({
      kind: "marquee",
      rect: { x: 240, y: 50, width: 520, height: 10 },
      hits: [b, c, d],
    });
  });

  it("a box starts only after the pointer moved 4 pixels", () => {
    expect(walk(START, box(at(240, 50), [at(243, 50)], SHIFT, null)).interaction.kind).toBe(
      "pressing",
    );
    expect(walk(START, box(at(240, 50), [at(244, 50)], SHIFT, null)).interaction.kind).toBe(
      "marquee",
    );
  });

  it("⇧2 fits the selected cards with a glide, and does nothing without a selection", () => {
    const fitted = step(selected(b, c), key("Digit2", SHIFT), BOARD);
    expect(fitted.state.view).toEqual(
      fitView({ x: 250, y: 0, width: 486, height: 100 }, BOARD.viewport),
    );
    expect(fitted.effects).toEqual([{ type: "glide" }]);
    const nothing = step(START, key("Digit2", SHIFT), BOARD);
    expect(nothing.state).toBe(START);
    expect(nothing.effects).toEqual([]);
  });

  it("Escape with nothing selected and nothing going on is left to the page", () => {
    expect(step(START, key("Escape"), BOARD).state).toBe(START);
  });

  it("the clear button of the bar clears", () => {
    expect(shown(walk(selected(a, b), [{ type: "deselected" }]).selection)).toEqual([]);
  });
});

describe("dragging cards", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map(noteId) as [NoteId, NoteId, NoteId, NoteId];
  const [beds, harvest] = [sectionId("s1"), sectionId("s2")];
  const frame = (id: SectionId, x: number, width: number): FramePlacement => ({
    section: section(id, id),
    depth: 0,
    rect: { x, y: 0, width, height: 400 },
  });
  const card = (note: NoteId, x: number, y: number, home: SectionId | null): CardPlacement => ({
    note,
    section: home,
    rect: { x, y, width: 200, height: 100 },
    stored: note === a ? { x, y } : null,
  });
  const BOARD: Context = {
    ...CONTEXT,
    cards: [
      card(a, 20, 20, beds),
      card(b, 20, 140, beds),
      card(c, 520, 20, harvest),
      card(d, 1100, 20, null),
    ],
    frames: [frame(beds, 0, 400), frame(harvest, 500, 400)],
  };
  const selected = (...notes: readonly NoteId[]): Input => ({
    ...START,
    selection: selectionOf(notes),
  });
  const zoomed = (zoom: number, from: Input = START): Input => ({
    ...from,
    view: { x: 0, y: 0, zoom },
  });
  const grab = (note: NoteId, view: View = START.view, mods: Mods = NONE): InputEvent => {
    const rect = BOARD.cards.find((placement) => placement.note === note)?.rect;
    if (rect === undefined) {
      throw new Error(`no card ${note}`);
    }
    const centre = {
      x: (rect.x + 100) * view.zoom + view.x,
      y: (rect.y + 50) * view.zoom + view.y,
    };
    return press(centre.x, centre.y, "primary", "card", mods, note);
  };
  const walk = (from: Input, events: readonly InputEvent[]) => {
    let input = from;
    const effects: InteractionEffect[] = [];
    for (const event of events) {
      const next = step(input, event, BOARD);
      input = next.state;
      effects.push(...next.effects);
    }
    return { input, effects };
  };
  const by = (
    event: InputEvent,
    dx: number,
    dy: number,
    buttons: readonly Button[] = ["primary"],
  ) => {
    if (event.type !== "pressed") {
      throw new Error("not a press");
    }
    return move(event.at.x + dx, event.at.y + dy, buttons);
  };
  const dragging = (input: Input) => {
    if (input.interaction.kind !== "draggingCards") {
      throw new Error(`not dragging but ${input.interaction.kind}`);
    }
    return input.interaction;
  };

  it.each<[string, Input, NoteId, readonly NoteId[]]>([
    ["an unselected card alone, the selection kept", selected(b, c), a, [a]],
    ["the selection when the card is one of two or more", selected(c, a, b), b, [a, b, c]],
    ["the card alone when it is the only one selected", selected(a), a, [a]],
  ])("a press on a card and 4 pixels drag %s", (_name, from, note, ids) => {
    const press = grab(note);
    const { input } = walk(from, [press, by(press, 4, 0)]);
    expect(dragging(input).cards.map((entry) => entry.note)).toEqual(ids);
    expect(input.selection).toBe(from.selection);
  });

  it.each<[string, Mods]>([
    ["⇧", SHIFT],
    ["⌘", CMD],
    ["⌥", { ...NONE, alt: true }],
  ])("a %s-press on a card drags nothing", (_name, mods) => {
    const press = grab(a, START.view, mods);
    expect(walk(START, [press, by(press, 40, 0)]).input.interaction.kind).toBe("idle");
  });

  it("a click on a card that moved less than 4 pixels selects it alone and drops nothing", () => {
    const press = grab(a);
    const { input, effects } = walk(selected(b, c), [press, by(press, 3, 0), by(press, 3, 0, [])]);
    expect(input.interaction.kind).toBe("idle");
    expect(selectedIn(input.selection, [a, b, c, d])).toEqual([a]);
    expect(effects).toEqual([]);
  });

  it.each([0.04, 1, 2.5])("a card follows the pointer pixel for pixel at zoom %s", (zoom) => {
    const view = { x: 0, y: 0, zoom };
    const press = grab(a, view);
    const { input } = walk(zoomed(zoom), [press, by(press, 30, -12), by(press, 157, 41)]);
    const { offset } = dragging(input);
    expect(offset.x * zoom).toBeCloseTo(157, 9);
    expect(offset.y * zoom).toBeCloseTo(41, 9);
  });

  it.each<[string, InputEvent]>([
    [
      "a wheel pan",
      { type: "scrolled", at: { x: 300, y: 300 }, dx: 60, dy: -45, mods: NONE, target: "card" },
    ],
    ["a zoom key", key("Equal", CMD)],
    ["a stopped glide", { type: "glideStopped", view: { x: -115, y: 49.5, zoom: 1.25 } }],
  ])("%s in the middle of a drag keeps the card under the pointer", (_name, change) => {
    const press = grab(a);
    const pointer = { x: press.type === "pressed" ? press.at.x + 40 : 0, y: 0 };
    const held = by(press, 40, 30);
    const { input } = walk(START, [press, held, change]);
    const drag = dragging(input);
    expect(input.view).not.toEqual(START.view);
    const at = held.type === "moved" ? held.at : pointer;
    const grabbed = {
      x: (drag.grab.x + drag.offset.x) * input.view.zoom + input.view.x,
      y: (drag.grab.y + drag.offset.y) * input.view.zoom + input.view.y,
    };
    expect(grabbed.x).toBeCloseTo(at.x, 9);
    expect(grabbed.y).toBeCloseTo(at.y, 9);
  });

  it("starts a drag from the view a stopped glide shows, so the card stays under the pointer", () => {
    const shown = { x: -90, y: -272.5, zoom: 1 };
    const target = { ...START, view: { x: 0, y: 0, zoom: 0.5 } };
    const press = grab(a, shown);
    const { input } = walk(target, [
      { type: "glideStopped", view: shown },
      press,
      by(press, 10, 10),
    ]);
    const drag = dragging(input);
    const grabbed = {
      x: (drag.grab.x + drag.offset.x) * input.view.zoom + input.view.x,
      y: (drag.grab.y + drag.offset.y) * input.view.zoom + input.view.y,
    };
    expect(press.type === "pressed" ? [press.at.x + 10, press.at.y + 10] : []).toEqual([
      grabbed.x,
      grabbed.y,
    ]);
    expect(drag.grab).toEqual({ x: 120, y: 70 });
  });

  it("drops nothing when a drag ends where it began", () => {
    const press = grab(b);
    const { input, effects } = walk(START, [
      press,
      by(press, 40, 30),
      by(press, 0.3, -0.2),
      by(press, 0.3, -0.2, []),
    ]);
    expect(input.interaction).toEqual(IDLE);
    expect(effects).toEqual([]);
  });

  it("lights the section a card would land in, and none while it stays in its own", () => {
    const press = grab(a);
    expect(dragging(walk(START, [press, by(press, 100, 0)]).input).landing).toEqual([]);
    expect(dragging(walk(START, [press, by(press, 520, 0)]).input).landing).toEqual([harvest]);
    expect(dragging(walk(START, [press, by(press, 1100, 0)]).input).landing).toEqual([]);
  });

  it("drops one move for each card whose section changes and a position for every moved card", () => {
    const press = grab(b);
    const { input, effects } = walk(selected(a, b, c), [
      press,
      by(press, 500, 0),
      by(press, 500, 0, []),
    ]);
    expect(input.interaction).toEqual(IDLE);
    expect(effects).toEqual([
      {
        type: "dropped",
        cards: [
          {
            note: a,
            to: { x: 520, y: 20 },
            section: { from: beds, to: harvest },
          },
          { note: b, to: { x: 520, y: 140 }, section: { from: beds, to: harvest } },
          { note: c, to: { x: 1020, y: 20 }, section: { from: harvest, to: null } },
        ],
      },
    ]);
  });

  it("drops a card moved inside its own section as a position alone", () => {
    const press = grab(a);
    const { effects } = walk(START, [press, by(press, 50.4, 30.6), by(press, 50.4, 30.6, [])]);
    expect(effects).toEqual([
      {
        type: "dropped",
        cards: [{ note: a, to: { x: 70, y: 51 }, section: null }],
      },
    ]);
  });

  it("drops nothing for a card let go where it is stored", () => {
    const press = grab(a);
    const { effects } = walk(START, [
      press,
      by(press, 40, 0),
      by(press, 0, 0),
      by(press, 0, 0, []),
    ]);
    expect(effects).toEqual([]);
  });

  it.each<[string, InputEvent]>([
    ["Escape", key("Escape")],
    ["a cancelled pointer", { type: "cancelled" }],
    ["lost window focus", { type: "blur" }],
    ["a replaced board", { type: "boardReplaced", view: DEFAULT_VIEW }],
    ["the removal of a dragged note", { type: "noteRemoved", note: b }],
  ])("%s ends the drag, puts every card back and drops nothing", (_name, end) => {
    const press = grab(a);
    const from = selected(a, b, c);
    const { input, effects } = walk(from, [press, by(press, 500, 0), end, by(press, 600, 0, [])]);
    expect(input.interaction).toEqual(IDLE);
    expect(effects).toEqual([]);
    expect(draggedBy(input.interaction, a)).toBeNull();
  });

  it("Escape ends the drag and keeps the selection", () => {
    const press = grab(a);
    const from = selected(a, b, c);
    const { input } = walk(from, [press, by(press, 500, 0), key("Escape")]);
    expect(selectedIn(input.selection, [a, b, c, d])).toEqual([a, b, c]);
  });

  it("the removal of a note that is not dragged keeps the drag going", () => {
    const press = grab(a);
    const { input } = walk(START, [press, by(press, 500, 0), { type: "noteRemoved", note: c }]);
    expect(dragging(input).cards.map((entry) => entry.note)).toEqual([a]);
  });

  it("never stays in a drag once a move reports the button up", () => {
    let seed = 11;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    for (let round = 0; round < 2_000; round += 1) {
      let input = pick([START, selected(a, b), selected(b, c, d)]);
      for (let index = 0; index < 20; index += 1) {
        const x = Math.round(next() * 1400);
        const y = Math.round(next() * 300);
        const event = pick<InputEvent>([
          press(
            x,
            y,
            pick<Button>(["primary", "secondary"]),
            "card",
            pick([NONE, NONE, SHIFT]),
            pick([a, b, c, d]),
          ),
          move(
            x,
            y,
            pick<readonly Button[]>([[], ["primary"], ["secondary"], ["primary", "secondary"]]),
          ),
          key(pick(["Escape", "Equal", "Digit0", "Space"]), pick([NONE, CMD])),
          { type: "noteRemoved", note: pick([a, b, c, d]) },
          { type: "blur" },
          { type: "cancelled" },
        ]);
        input = step(input, event, BOARD).state;
        const state = input.interaction;
        if (event.type === "moved" && "button" in state) {
          expect(event.buttons).toContain(state.button);
        }
      }
    }
  });
});

describe("the view a board opens at", () => {
  it.each<[string, View, View]>([
    ["a saved view", { x: -120, y: 35.5, zoom: 0.5 }, { x: -120, y: 35.5, zoom: 0.5 }],
    ["a zoom beyond the closest", { x: 10, y: 20, zoom: 9 }, { x: 10, y: 20, zoom: MAX_ZOOM }],
    ["a zoom beyond the farthest", { x: 10, y: 20, zoom: 0.001 }, { x: 10, y: 20, zoom: MIN_ZOOM }],
    ["a zoom of 0", { x: 10, y: 20, zoom: 0 }, DEFAULT_VIEW],
    ["a position that is not a number", { x: Number.NaN, y: 20, zoom: 1 }, DEFAULT_VIEW],
    ["a position no card can be found at", { x: 1e308, y: 20, zoom: 1 }, DEFAULT_VIEW],
    ["a position far beyond any board", { x: 10, y: -2e7, zoom: 1 }, DEFAULT_VIEW],
  ])("is %s as it can be shown", (_name, saved, shown) => {
    expect(run([key("Equal", CMD), { type: "boardReplaced", view: saved }]).view).toEqual(shown);
  });
});

describe("nudging the selected cards", () => {
  const [a, b, c] = ["a", "b", "c"].map(noteId) as [NoteId, NoteId, NoteId];
  const placed = (note: NoteId, x: number, stored: Point | null): CardPlacement => ({
    note,
    section: null,
    rect: { x, y: 40, width: 200, height: 100 },
    stored,
  });
  const BOARD: Context = {
    ...CONTEXT,
    cards: [placed(a, 20, { x: 20, y: 40 }), placed(b, 300.4, null), placed(c, 600, null)],
  };
  const ALT = { ...NONE, alt: true };
  const from = { ...START, selection: selectionOf([a, b]) };

  it.each<[string, string, Mods, number, number]>([
    ["⌥→ one to the right", "ArrowRight", ALT, 1, 0],
    ["⌥← one to the left", "ArrowLeft", ALT, -1, 0],
    ["⌥↑ one up", "ArrowUp", ALT, 0, -1],
    ["⇧⌥↓ ten down", "ArrowDown", { ...ALT, shift: true }, 0, 10],
  ])("%s places every selected card, and nothing else", (_name, code, mods, dx, dy) => {
    const nudged = step(from, key(code, mods), BOARD);
    expect(nudged.state).toBe(from);
    expect(nudged.effects).toEqual([
      {
        type: "nudged",
        cards: [
          { note: a, to: { x: 20 + dx, y: 40 + dy }, section: null },
          { note: b, to: { x: 300.4 + dx, y: 40 + dy }, section: null },
        ],
      },
    ]);
  });

  it("moves the note of a card a nudge carries into another section, as a drop does", () => {
    const harvest = sectionId("s2");
    const into: Context = {
      ...BOARD,
      frames: [
        {
          section: section("s2", "Harvest"),
          depth: 0,
          rect: { x: 0, y: 95, width: 600, height: 300 },
        },
      ],
    };
    const nudged = step(from, key("ArrowDown", { ...ALT, shift: true }), into);
    expect(nudged.effects).toEqual([
      {
        type: "nudged",
        cards: [
          {
            note: a,
            to: { x: 20, y: 50 },
            section: { from: null, to: harvest },
          },
          { note: b, to: { x: 300.4, y: 50 }, section: { from: null, to: harvest } },
        ],
      },
    ]);
  });

  it.each<[string, Input, InputEvent]>([
    ["nothing selected", START, key("ArrowRight", ALT)],
    ["the arrow without ⌥", from, key("ArrowRight")],
    ["⌥→ in the text", from, key("ArrowRight", ALT, "text")],
  ])("does nothing with %s", (_name, input, event) => {
    const nudged = step(input, event, BOARD);
    expect(nudged.state).toBe(input);
    expect(nudged.effects).toEqual([]);
  });

  it("does nothing during a drag", () => {
    const grab = press(120, 90, "primary", "card", NONE, a);
    const dragging = [grab, move(140, 90)].reduce(
      (input, event) => step(input, event, BOARD).state,
      from,
    );
    expect(dragging.interaction.kind).toBe("draggingCards");
    expect(step(dragging, key("ArrowRight", ALT), BOARD).effects).toEqual([]);
  });
});
