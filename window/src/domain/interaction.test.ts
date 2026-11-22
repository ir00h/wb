import { describe, expect, it } from "vitest";
import { noteId } from "./boards.fixture";
import {
  type Button,
  type Context,
  type Focus,
  IDLE,
  type Input,
  type InputEvent,
  type Interaction,
  type Mods,
  START,
  step,
  type Target,
} from "./interaction";
import { MAX_ZOOM, MIN_ZOOM, type Point, toWorld, type View } from "./view";

const plantList = noteId("n1");
const NONE: Mods = { meta: false, ctrl: false, alt: false, shift: false };
const CMD: Mods = { ...NONE, meta: true };
const SHIFT: Mods = { ...NONE, shift: true };
const CONTEXT: Context = {
  viewport: { width: 800, height: 600 },
  bounds: { x: 40, y: 44, width: 1360, height: 960 },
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
): InputEvent => ({ type: "pressed", at: at(x, y), button, target, mods });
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
): InputEvent => ({ type: "keyDown", code, mods, focus, repeat });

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
    ["primary on a card", START, press(10, 10, "primary", "card"), "idle"],
    ["primary on the card being edited", START, press(10, 10, "primary", "editingCard"), "idle"],
    ["primary on a control", START, press(10, 10, "primary", "control"), "idle"],
    ["the middle button on empty space", START, press(10, 10, "other"), "idle"],
    ["shift and primary on empty space", START, press(10, 10, "primary", "empty", SHIFT), "idle"],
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
    ["Escape is pressed in the editor", { type: "escape" }],
    ["Escape is pressed on the canvas", key("Escape")],
    ["the window loses focus", { type: "blur" }],
    ["the board is replaced", { type: "boardReplaced" }],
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
    expect(run([{ type: "boardReplaced" }], panning).view).toEqual(START.view);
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
          { type: "keyUp", code: "Space" },
          { type: "doubleClicked", note: plantList },
          { type: "blur" },
          { type: "cancelled" },
        ]);
        input = step(input, event, CONTEXT).state;
        const state = input.interaction;
        if (event.type === "moved" && (state.kind === "pressing" || state.kind === "panning")) {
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

  it("does nothing while typing in the editor", () => {
    for (const code of ["Equal", "Minus", "Digit0", "Digit1", "Space", "Escape", "ArrowUp"]) {
      for (const mods of [NONE, CMD, SHIFT]) {
        expect(step(editing, key(code, mods, "text"), CONTEXT).state).toBe(editing);
      }
    }
  });

  it("Space is held until it is let go or the window loses focus", () => {
    expect(spaceHeld.space).toBe(true);
    expect(run([{ type: "keyUp", code: "Space" }], spaceHeld).space).toBe(false);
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
    { type: "escape" },
    { type: "blur" },
    { type: "boardReplaced" },
    { type: "noteRemoved", note: plantList },
    { type: "editorBlurred", note: plantList },
  ])("leaves editing on $type", (event) => {
    const left = step(editing, event, CONTEXT);
    expect(left.state.interaction).toEqual(IDLE);
    expect(left.effects).toEqual([{ type: "editorClosed", note: plantList }]);
  });

  it("closes one editor before it opens another", () => {
    const seeds = noteId("n2");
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

  it("a click on a card while editing leaves the editor open", () => {
    expect(run([press(10, 10, "primary", "card"), lift(10, 10)], editing)).toBe(editing);
  });
});
