import type { NoteId } from "../bindings/NoteId";
import { unreachable } from "./exhaustive";
import type { Rect } from "./layout";
import {
  actualSize,
  centreOf,
  DEFAULT_VIEW,
  fitView,
  type Point,
  panBy,
  type Size,
  type View,
  wheelZoomFactor,
  ZOOM_IN,
  ZOOM_OUT,
  zoomAt,
} from "./view";

export const START_DISTANCE = 4;

export type Button = "primary" | "secondary" | "other";

export type Target = "card" | "editingCard" | "empty" | "control" | "text";

export type Focus = "canvas" | "control" | "text";

export type Mods = {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
};

export type Intent = "pan";

export type Interaction =
  | { readonly kind: "idle" }
  | {
      readonly kind: "pressing";
      readonly intent: Intent;
      readonly target: Target;
      readonly button: Button;
      readonly start: Point;
    }
  | { readonly kind: "panning"; readonly button: Button; readonly last: Point }
  | { readonly kind: "editing"; readonly note: NoteId };

export type Drag = Extract<Interaction, { readonly button: Button }>;

export type Resting = Exclude<Interaction, Drag>;

export type Input = {
  readonly interaction: Interaction;
  readonly view: View;
  readonly space: boolean;
};

export type InputEvent =
  | {
      readonly type: "pressed";
      readonly at: Point;
      readonly button: Button;
      readonly target: Target;
      readonly mods: Mods;
    }
  | { readonly type: "moved"; readonly at: Point; readonly buttons: readonly Button[] }
  | { readonly type: "cancelled" }
  | {
      readonly type: "scrolled";
      readonly at: Point;
      readonly dx: number;
      readonly dy: number;
      readonly mods: Mods;
      readonly target: Target;
    }
  | {
      readonly type: "keyDown";
      readonly code: string;
      readonly mods: Mods;
      readonly focus: Focus;
      readonly repeat: boolean;
    }
  | { readonly type: "keyUp"; readonly code: string }
  | { readonly type: "doubleClicked"; readonly note: NoteId }
  | { readonly type: "escape" }
  | { readonly type: "blur" }
  | { readonly type: "boardReplaced" }
  | { readonly type: "editorBlurred"; readonly note: NoteId }
  | { readonly type: "noteRemoved"; readonly note: NoteId }
  | { readonly type: "editorKept"; readonly note: NoteId };

export type Context = {
  readonly viewport: Size;
  readonly bounds: Rect | null;
};

export type InteractionEffect =
  | { readonly type: "editorOpened"; readonly note: NoteId }
  | { readonly type: "editorClosed"; readonly note: NoteId }
  | { readonly type: "glide" };

export type Step = {
  readonly state: Input;
  readonly effects: readonly InteractionEffect[];
};

type Moved<State extends Interaction = Interaction> = {
  readonly interaction: State;
  readonly effects: readonly InteractionEffect[];
};

export const IDLE = { kind: "idle" } as const satisfies Interaction;

export const START: Input = { interaction: IDLE, view: DEFAULT_VIEW, space: false };

type Kind = Interaction["kind"];

const EVERY_STATE: readonly Kind[] = ["idle", "pressing", "panning", "editing"];

type Press = { readonly button: Button; readonly space: boolean; readonly target: Target };

type PressRow = {
  readonly button?: Button | "any";
  readonly space?: boolean;
  readonly targets?: readonly Target[];
  readonly shift?: boolean;
  readonly intent: Intent | null;
};

export const PRESSES: readonly PressRow[] = [
  { button: "any", targets: ["text", "editingCard"], intent: null },
  { button: "secondary", intent: "pan" },
  { button: "primary", space: true, intent: "pan" },
  { button: "other", intent: null },
  { targets: ["control"], intent: null },
  { targets: ["card"], intent: null },
  { targets: ["empty"], shift: true, intent: null },
  { targets: ["empty"], intent: "pan" },
];

function fits(row: PressRow, press: Press, mods: Mods): boolean {
  return (
    (row.targets === undefined || row.targets.includes(press.target)) &&
    (row.button === "any" || (row.button ?? "primary") === press.button) &&
    (row.space === undefined || row.space === press.space) &&
    (row.shift === undefined || row.shift === mods.shift)
  );
}

function intentOf(press: Press, mods: Mods): Intent | null {
  return PRESSES.find((row) => fits(row, press, mods))?.intent ?? null;
}

export type Command = "zoomIn" | "zoomOut" | "actualSize" | "fitAll" | "holdSpace" | "escape";

type Chord = { readonly code: string; readonly mod: boolean; readonly shift: boolean | "free" };

type ChordRow = {
  readonly chords: readonly Chord[];
  readonly command: Command;
  readonly states: readonly Kind[];
};

const withMod = (code: string, shift: boolean | "free" = false): Chord => ({
  code,
  mod: true,
  shift,
});

export const CHORDS: readonly ChordRow[] = [
  {
    chords: [withMod("ArrowUp", "free"), withMod("Equal", "free"), withMod("NumpadAdd", "free")],
    command: "zoomIn",
    states: EVERY_STATE,
  },
  {
    chords: [withMod("ArrowDown"), withMod("Minus"), withMod("NumpadSubtract")],
    command: "zoomOut",
    states: EVERY_STATE,
  },
  { chords: [withMod("Digit0"), withMod("Numpad0")], command: "actualSize", states: EVERY_STATE },
  {
    chords: [{ code: "Digit1", mod: false, shift: true }],
    command: "fitAll",
    states: ["idle", "editing"],
  },
  {
    chords: [{ code: "Space", mod: false, shift: "free" }],
    command: "holdSpace",
    states: ["idle", "pressing", "panning"],
  },
  {
    chords: [{ code: "Escape", mod: false, shift: "free" }],
    command: "escape",
    states: EVERY_STATE,
  },
];

function matches(chord: Chord, code: string, mods: Mods): boolean {
  return (
    chord.code === code &&
    chord.mod === (mods.meta || mods.ctrl) &&
    !mods.alt &&
    (chord.shift === "free" || chord.shift === mods.shift)
  );
}

function commandOf(code: string, mods: Mods, kind: Kind): Command | null {
  const row = CHORDS.find(
    (candidate) =>
      candidate.states.includes(kind) &&
      candidate.chords.some((chord) => matches(chord, code, mods)),
  );
  return row?.command ?? null;
}

const rest = <State extends Interaction>(interaction: State): Moved<State> => ({
  interaction,
  effects: [],
});

function release(_drag: Drag): Moved<Resting> {
  return rest(IDLE);
}

function leave(state: Interaction): Moved<Resting> {
  switch (state.kind) {
    case "idle":
      return rest(state);
    case "pressing":
    case "panning":
      return release(state);
    case "editing":
      return { interaction: IDLE, effects: [{ type: "editorClosed", note: state.note }] };
    default:
      return unreachable(state);
  }
}

function edit(state: Interaction, note: NoteId): Moved {
  if (state.kind === "editing" && state.note === note) {
    return rest(state);
  }
  const left = leave(state);
  return {
    interaction: { kind: "editing", note },
    effects: [...left.effects, { type: "editorOpened", note }],
  };
}

const isDrag = (state: Interaction): state is Drag =>
  state.kind === "pressing" || state.kind === "panning";

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

const unchanged = (input: Input): Step => ({ state: input, effects: [] });

function onInteraction(input: Input, moved: Moved): Step {
  if (moved.interaction === input.interaction && moved.effects.length === 0) {
    return unchanged(input);
  }
  return { state: { ...input, interaction: moved.interaction }, effects: moved.effects };
}

function withView(input: Input, view: View, effects: readonly InteractionEffect[] = []): Step {
  return { state: { ...input, view }, effects };
}

function press(input: Input, event: Extract<InputEvent, { type: "pressed" }>): Step {
  const state = input.interaction;
  if (isDrag(state)) {
    return unchanged(input);
  }
  const intent = intentOf(
    { button: event.button, space: input.space, target: event.target },
    event.mods,
  );
  if (intent === null) {
    return unchanged(input);
  }
  const left = leave(state);
  return {
    state: {
      ...input,
      interaction: {
        kind: "pressing",
        intent,
        target: event.target,
        button: event.button,
        start: event.at,
      },
    },
    effects: left.effects,
  };
}

function move(input: Input, at: Point, buttons: readonly Button[]): Step {
  const state = input.interaction;
  if (!isDrag(state)) {
    return unchanged(input);
  }
  if (!buttons.includes(state.button)) {
    return onInteraction(input, release(state));
  }
  switch (state.kind) {
    case "pressing":
      if (distance(at, state.start) < START_DISTANCE) {
        return unchanged(input);
      }
      return {
        state: {
          ...input,
          interaction: { kind: "panning", button: state.button, last: at },
          view: panBy(input.view, at.x - state.start.x, at.y - state.start.y),
        },
        effects: [],
      };
    case "panning":
      return {
        state: {
          ...input,
          interaction: { ...state, last: at },
          view: panBy(input.view, at.x - state.last.x, at.y - state.last.y),
        },
        effects: [],
      };
    default:
      return unreachable(state);
  }
}

function scroll(input: Input, event: Extract<InputEvent, { type: "scrolled" }>): Step {
  if (event.target === "text") {
    return unchanged(input);
  }
  if (event.mods.meta || event.mods.ctrl) {
    return withView(input, zoomAt(input.view, event.at, wheelZoomFactor(event.dy)));
  }
  return withView(input, panBy(input.view, -event.dx, -event.dy));
}

function run(input: Input, command: Command, context: Context): Step {
  const centre = centreOf(context.viewport);
  switch (command) {
    case "zoomIn":
      return withView(input, zoomAt(input.view, centre, ZOOM_IN));
    case "zoomOut":
      return withView(input, zoomAt(input.view, centre, ZOOM_OUT));
    case "actualSize":
      return withView(input, actualSize(input.view, context.viewport));
    case "fitAll":
      return context.bounds === null
        ? unchanged(input)
        : withView(input, fitView(context.bounds, context.viewport), [{ type: "glide" }]);
    case "holdSpace":
      return { state: { ...input, space: true }, effects: [] };
    case "escape":
      return onInteraction(input, leave(input.interaction));
    default:
      return unreachable(command);
  }
}

function spaceIsFree(event: Extract<InputEvent, { type: "keyDown" }>): boolean {
  return !event.repeat && event.focus === "canvas";
}

function keyDown(
  input: Input,
  event: Extract<InputEvent, { type: "keyDown" }>,
  context: Context,
): Step {
  if (event.focus === "text") {
    return unchanged(input);
  }
  const command = commandOf(event.code, event.mods, input.interaction.kind);
  if (command === null || (command === "holdSpace" && !spaceIsFree(event))) {
    return unchanged(input);
  }
  return run(input, command, context);
}

export function step(input: Input, event: InputEvent, context: Context): Step {
  const state = input.interaction;
  switch (event.type) {
    case "pressed":
      return press(input, event);
    case "moved":
      return move(input, event.at, event.buttons);
    case "scrolled":
      return scroll(input, event);
    case "keyDown":
      return keyDown(input, event, context);
    case "keyUp":
      return event.code === "Space"
        ? { state: { ...input, space: false }, effects: [] }
        : unchanged(input);
    case "doubleClicked":
      return onInteraction(input, edit(state, event.note));
    case "editorKept":
      return state.kind === "editing" && state.note === event.note
        ? unchanged(input)
        : onInteraction(input, { interaction: { kind: "editing", note: event.note }, effects: [] });
    case "escape":
    case "cancelled":
      return onInteraction(input, leave(state));
    case "blur": {
      const left = onInteraction(input, leave(state));
      return { state: { ...left.state, space: false }, effects: left.effects };
    }
    case "boardReplaced": {
      const left = onInteraction(input, leave(state));
      return { state: { ...left.state, view: DEFAULT_VIEW }, effects: left.effects };
    }
    case "editorBlurred":
    case "noteRemoved":
      return state.kind === "editing" && state.note === event.note
        ? onInteraction(input, leave(state))
        : unchanged(input);
    default:
      return unreachable(event);
  }
}
