import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import { unreachable } from "./exhaustive";
import {
  type CardPlacement,
  enclosing,
  type FramePlacement,
  overlaps,
  type Rect,
  sectionUnder,
} from "./layout";
import {
  isSelected,
  NOTHING_SELECTED,
  type Selection,
  selectedIn,
  selectionOf,
  toggled,
  without,
} from "./selection";
import {
  actualSize,
  centreOf,
  DEFAULT_VIEW,
  fitView,
  opened,
  type Point,
  panBy,
  type Size,
  toWorld,
  type View,
  wheelZoomFactor,
  ZOOM_IN,
  ZOOM_OUT,
  zoomAt,
} from "./view";

export const START_DISTANCE = 4;

export type Button = "primary" | "secondary" | "other";

export type Target =
  | "card"
  | "editingCard"
  | "empty"
  | "sectionTitle"
  | "control"
  | "text"
  | "tool";

export type Focus = "canvas" | "control" | "text";

export type Mods = {
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
};

export type Intent = "pan" | "box" | "select" | "toggle" | "move";

export type DraggedCard = {
  readonly note: NoteId;
  readonly rect: Rect;
  readonly stored: Point | null;
  readonly section: SectionId | null;
};

export type Interaction =
  | { readonly kind: "idle" }
  | {
      readonly kind: "pressing";
      readonly intent: Intent;
      readonly target: Target;
      readonly button: Button;
      readonly start: Point;
      readonly card: NoteId | null;
    }
  | { readonly kind: "panning"; readonly button: Button; readonly last: Point }
  | {
      readonly kind: "marquee";
      readonly button: Button;
      readonly start: Point;
      readonly rect: Rect;
      readonly base: readonly NoteId[];
      readonly hits: readonly NoteId[];
    }
  | {
      readonly kind: "draggingCards";
      readonly button: Button;
      readonly grab: Point;
      readonly pointer: Point;
      readonly cards: readonly DraggedCard[];
      readonly offset: Point;
      readonly landing: readonly SectionId[];
    }
  | { readonly kind: "editing"; readonly note: NoteId };

export type Drag = Extract<Interaction, { readonly button: Button }>;

export type Resting = Exclude<Interaction, Drag>;

export type Input = {
  readonly interaction: Interaction;
  readonly view: View;
  readonly space: boolean;
  readonly selection: Selection;
};

export type InputEvent =
  | {
      readonly type: "pressed";
      readonly at: Point;
      readonly button: Button;
      readonly target: Target;
      readonly mods: Mods;
      readonly card: NoteId | null;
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
  | { readonly type: "deselected" }
  | { readonly type: "boardReplaced"; readonly view: View }
  | { readonly type: "glideStopped"; readonly view: View }
  | { readonly type: "editorBlurred"; readonly note: NoteId }
  | { readonly type: "noteRemoved"; readonly note: NoteId }
  | { readonly type: "editorKept"; readonly note: NoteId };

export type Context = {
  readonly viewport: Size;
  readonly bounds: Rect | null;
  readonly cards: readonly CardPlacement[];
  readonly frames: readonly FramePlacement[];
};

export type Dropped = {
  readonly note: NoteId;
  readonly from: Point | null;
  readonly to: Point;
  readonly section: { readonly from: SectionId | null; readonly to: SectionId | null } | null;
};

export type InteractionEffect =
  | { readonly type: "editorOpened"; readonly note: NoteId }
  | { readonly type: "editorClosed"; readonly note: NoteId }
  | { readonly type: "glide" }
  | { readonly type: "dropped"; readonly cards: readonly Dropped[] }
  | { readonly type: "nudged"; readonly cards: readonly Dropped[] };

export type Step = {
  readonly state: Input;
  readonly effects: readonly InteractionEffect[];
};

export const IDLE = { kind: "idle" } as const satisfies Interaction;

export const START: Input = {
  interaction: IDLE,
  view: DEFAULT_VIEW,
  space: false,
  selection: NOTHING_SELECTED,
};

type Kind = Interaction["kind"];

const EVERY_STATE: readonly Kind[] = [
  "idle",
  "pressing",
  "panning",
  "marquee",
  "draggingCards",
  "editing",
];

type Press = { readonly button: Button; readonly space: boolean; readonly target: Target };

type PressRow = {
  readonly button?: Button | "any";
  readonly space?: boolean;
  readonly targets?: readonly Target[];
  readonly shift?: boolean;
  readonly meta?: boolean;
  readonly alt?: boolean;
  readonly intent: Intent | null;
};

export const PRESSES: readonly PressRow[] = [
  { button: "any", targets: ["text", "editingCard", "tool"], intent: null },
  { button: "secondary", intent: "pan" },
  { button: "primary", space: true, intent: "pan" },
  { button: "other", intent: null },
  { targets: ["control"], intent: null },
  { targets: ["card"], shift: true, intent: "toggle" },
  { targets: ["card"], meta: true, intent: "select" },
  { targets: ["card"], alt: true, intent: "select" },
  { targets: ["card"], intent: "move" },
  { targets: ["empty", "sectionTitle"], shift: true, intent: "box" },
  { targets: ["empty", "sectionTitle"], intent: "pan" },
];

function fits(row: PressRow, press: Press, mods: Mods): boolean {
  return (
    (row.targets === undefined || row.targets.includes(press.target)) &&
    (row.button === "any" || (row.button ?? "primary") === press.button) &&
    (row.space === undefined || row.space === press.space) &&
    (row.shift === undefined || row.shift === mods.shift) &&
    (row.meta === undefined || row.meta === (mods.meta || mods.ctrl)) &&
    (row.alt === undefined || row.alt === mods.alt)
  );
}

function intentOf(press: Press, mods: Mods): Intent | null {
  return PRESSES.find((row) => fits(row, press, mods))?.intent ?? null;
}

export type Command =
  | "zoomIn"
  | "zoomOut"
  | "actualSize"
  | "fitAll"
  | "fitSelection"
  | "selectAll"
  | "holdSpace"
  | "escape"
  | "nudgeLeft"
  | "nudgeRight"
  | "nudgeUp"
  | "nudgeDown";

type Chord = {
  readonly code: string;
  readonly mod: boolean;
  readonly shift: boolean | "free";
  readonly alt?: boolean;
};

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

const withShift = (code: string): Chord => ({ code, mod: false, shift: true });

const withAlt = (code: string): Chord => ({ code, mod: false, shift: "free", alt: true });

export const NUDGE_STEP = 1;
export const LONG_NUDGE_STEP = 10;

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
  { chords: [withShift("Digit1")], command: "fitAll", states: ["idle", "editing"] },
  { chords: [withShift("Digit2")], command: "fitSelection", states: ["idle", "editing"] },
  { chords: [withMod("KeyA")], command: "selectAll", states: ["idle", "editing"] },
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
  { chords: [withAlt("ArrowLeft")], command: "nudgeLeft", states: ["idle"] },
  { chords: [withAlt("ArrowRight")], command: "nudgeRight", states: ["idle"] },
  { chords: [withAlt("ArrowUp")], command: "nudgeUp", states: ["idle"] },
  { chords: [withAlt("ArrowDown")], command: "nudgeDown", states: ["idle"] },
];

function matches(chord: Chord, code: string, mods: Mods): boolean {
  return (
    chord.code === code &&
    chord.mod === (mods.meta || mods.ctrl) &&
    (chord.alt === true) === mods.alt &&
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

const unchanged = (input: Input): Step => ({ state: input, effects: [] });

function rest(
  input: Input,
  interaction: Resting,
  selection: Selection = input.selection,
  effects: readonly InteractionEffect[] = [],
): Step {
  return { state: { ...input, interaction, selection }, effects };
}

function clicked(
  selection: Selection,
  press: Extract<Interaction, { kind: "pressing" }>,
): Selection {
  switch (press.intent) {
    case "select":
    case "move":
      return press.card === null ? selection : selectionOf([press.card]);
    case "toggle":
      return press.card === null ? selection : toggled(selection, press.card);
    case "pan":
      return press.target === "empty" && press.button === "primary" ? NOTHING_SELECTED : selection;
    case "box":
      return selection;
    default:
      return unreachable(press.intent);
  }
}

function release(input: Input, drag: Drag, context: Context): Step {
  switch (drag.kind) {
    case "pressing":
      return rest(input, IDLE, clicked(input.selection, drag));
    case "panning":
    case "marquee":
      return rest(input, IDLE);
    case "draggingCards": {
      const cards = dropped(drag, context);
      return rest(
        input,
        IDLE,
        input.selection,
        cards.length === 0 ? [] : [{ type: "dropped", cards }],
      );
    }
    default:
      return unreachable(drag);
  }
}

function leave(input: Input): Step {
  const state = input.interaction;
  switch (state.kind) {
    case "idle":
      return unchanged(input);
    case "pressing":
    case "panning":
    case "draggingCards":
      return rest(input, IDLE);
    case "marquee":
      return rest(input, IDLE, selectionOf(state.base));
    case "editing":
      return rest(input, IDLE, input.selection, [{ type: "editorClosed", note: state.note }]);
    default:
      return unreachable(state);
  }
}

function edit(input: Input, note: NoteId): Step {
  const state = input.interaction;
  if (state.kind === "editing" && state.note === note) {
    return unchanged(input);
  }
  const left = leave(input);
  return {
    state: { ...left.state, interaction: { kind: "editing", note } },
    effects: [...left.effects, { type: "editorOpened", note }],
  };
}

const isDrag = (state: Interaction): state is Drag =>
  state.kind === "pressing" ||
  state.kind === "panning" ||
  state.kind === "marquee" ||
  state.kind === "draggingCards";

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

function withView(input: Input, view: View, effects: readonly InteractionEffect[] = []): Step {
  return { state: { ...input, view }, effects };
}

const notesOf = (context: Context): readonly NoteId[] => context.cards.map((card) => card.note);

function between(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function touched(rect: Rect, view: View, context: Context): readonly NoteId[] {
  const corner = toWorld(view, rect);
  const world = { ...corner, width: rect.width / view.zoom, height: rect.height / view.zoom };
  return context.cards.filter((card) => overlaps(card.rect, world)).map((card) => card.note);
}

type Marquee = Extract<Interaction, { kind: "marquee" }>;

type DraggingCards = Extract<Interaction, { kind: "draggingCards" }>;

const moved = (rect: Rect, offset: Point): Rect => ({
  ...rect,
  x: rect.x + offset.x,
  y: rect.y + offset.y,
});

function landingOf(cards: readonly DraggedCard[], offset: Point, context: Context): SectionId[] {
  const landing = new Set<SectionId>();
  for (const card of cards) {
    const under = sectionUnder(context.frames, moved(card.rect, offset));
    if (under !== null && under !== card.section) {
      landing.add(under);
    }
  }
  return [...landing];
}

function dropped(drag: DraggingCards, context: Context): Dropped[] {
  const drops: Dropped[] = [];
  for (const card of drag.cards) {
    const rect = moved(card.rect, drag.offset);
    const to = { x: Math.round(rect.x), y: Math.round(rect.y) };
    const under = sectionUnder(context.frames, rect);
    const stays = card.stored !== null && card.stored.x === to.x && card.stored.y === to.y;
    if (stays && under === card.section) {
      continue;
    }
    drops.push({
      note: card.note,
      from: card.stored,
      to,
      section: under === card.section ? null : { from: card.section, to: under },
    });
  }
  return drops;
}

function dragCards(
  input: Input,
  pressing: Extract<Interaction, { kind: "pressing" }>,
  at: Point,
  context: Context,
): Step {
  const pressed = pressing.card;
  const selected = selectedIn(input.selection, notesOf(context));
  const ids =
    pressed !== null && selected.length > 1 && selected.includes(pressed) ? selected : [pressed];
  const cards = context.cards
    .filter((card) => ids.includes(card.note))
    .map((card) => ({
      note: card.note,
      rect: card.rect,
      stored: card.stored,
      section: card.section,
    }));
  if (cards.length === 0) {
    return rest(input, IDLE);
  }
  const grab = toWorld(input.view, pressing.start);
  return follow(
    input,
    {
      kind: "draggingCards",
      button: pressing.button,
      grab,
      pointer: at,
      cards,
      offset: { x: 0, y: 0 },
      landing: [],
    },
    at,
    context,
  );
}

function follow(input: Input, drag: DraggingCards, at: Point, context: Context): Step {
  const pointer = toWorld(input.view, at);
  const offset = { x: pointer.x - drag.grab.x, y: pointer.y - drag.grab.y };
  const landing = landingOf(drag.cards, offset, context);
  const same =
    landing.length === drag.landing.length &&
    landing.every((section, index) => drag.landing[index] === section);
  return {
    state: {
      ...input,
      interaction: { ...drag, pointer: at, offset, landing: same ? drag.landing : landing },
    },
    effects: [],
  };
}

function drawBox(input: Input, box: Marquee, at: Point, context: Context): Step {
  const rect = between(box.start, at);
  const hits = touched(rect, input.view, context);
  return {
    state: {
      ...input,
      interaction: { ...box, rect, hits },
      selection: selectionOf([...box.base, ...hits]),
    },
    effects: [],
  };
}

function press(input: Input, event: Extract<InputEvent, { type: "pressed" }>): Step {
  if (isDrag(input.interaction)) {
    return unchanged(input);
  }
  const intent = intentOf(
    { button: event.button, space: input.space, target: event.target },
    event.mods,
  );
  if (intent === null) {
    return unchanged(input);
  }
  const left = leave(input);
  return {
    state: {
      ...left.state,
      interaction: {
        kind: "pressing",
        intent,
        target: event.target,
        button: event.button,
        start: event.at,
        card: event.card,
      },
    },
    effects: left.effects,
  };
}

function begin(
  input: Input,
  pressing: Extract<Interaction, { kind: "pressing" }>,
  at: Point,
  context: Context,
): Step {
  switch (pressing.intent) {
    case "pan":
      return {
        state: {
          ...input,
          interaction: { kind: "panning", button: pressing.button, last: at },
          view: panBy(input.view, at.x - pressing.start.x, at.y - pressing.start.y),
        },
        effects: [],
      };
    case "box":
      return drawBox(
        input,
        {
          kind: "marquee",
          button: pressing.button,
          start: pressing.start,
          rect: between(pressing.start, pressing.start),
          base: selectedIn(input.selection, notesOf(context)),
          hits: [],
        },
        at,
        context,
      );
    case "move":
      return dragCards(input, pressing, at, context);
    case "select":
    case "toggle":
      return rest(input, IDLE);
    default:
      return unreachable(pressing.intent);
  }
}

function move(input: Input, at: Point, buttons: readonly Button[], context: Context): Step {
  const state = input.interaction;
  if (!isDrag(state)) {
    return unchanged(input);
  }
  if (!buttons.includes(state.button)) {
    return release(input, state, context);
  }
  switch (state.kind) {
    case "pressing":
      return distance(at, state.start) < START_DISTANCE
        ? unchanged(input)
        : begin(input, state, at, context);
    case "panning":
      return {
        state: {
          ...input,
          interaction: { ...state, last: at },
          view: panBy(input.view, at.x - state.last.x, at.y - state.last.y),
        },
        effects: [],
      };
    case "marquee":
      return drawBox(input, state, at, context);
    case "draggingCards":
      return follow(input, state, at, context);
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

function fitted(input: Input, bounds: Rect | null, context: Context): Step {
  return bounds === null
    ? unchanged(input)
    : withView(input, fitView(bounds, context.viewport), [{ type: "glide" }]);
}

function dismiss(input: Input, context: Context): Step {
  if (input.interaction.kind === "draggingCards") {
    return leave(input);
  }
  const left = leave(input);
  if (left.state === input && selectedIn(input.selection, notesOf(context)).length === 0) {
    return left;
  }
  return { state: { ...left.state, selection: NOTHING_SELECTED }, effects: left.effects };
}

function nudged(input: Input, context: Context, dx: number, dy: number): Step {
  const cards = context.cards
    .filter((card) => isSelected(input.selection, card.note))
    .map((card) => {
      const rect = moved(card.rect, { x: dx, y: dy });
      const under = sectionUnder(context.frames, rect);
      return {
        note: card.note,
        from: card.stored,
        to: { x: rect.x, y: rect.y },
        section: under === card.section ? null : { from: card.section, to: under },
      };
    });
  return cards.length === 0
    ? unchanged(input)
    : { state: input, effects: [{ type: "nudged", cards }] };
}

function run(input: Input, command: Command, context: Context, mods: Mods): Step {
  const centre = centreOf(context.viewport);
  const step = mods.shift ? LONG_NUDGE_STEP : NUDGE_STEP;
  switch (command) {
    case "zoomIn":
      return withView(input, zoomAt(input.view, centre, ZOOM_IN));
    case "zoomOut":
      return withView(input, zoomAt(input.view, centre, ZOOM_OUT));
    case "actualSize":
      return withView(input, actualSize(input.view, context.viewport));
    case "fitAll":
      return fitted(input, context.bounds, context);
    case "fitSelection":
      return fitted(
        input,
        enclosing(
          context.cards
            .filter((card) => isSelected(input.selection, card.note))
            .map((card) => card.rect),
        ),
        context,
      );
    case "selectAll":
      return { state: { ...input, selection: selectionOf(notesOf(context)) }, effects: [] };
    case "holdSpace":
      return { state: { ...input, space: true }, effects: [] };
    case "escape":
      return dismiss(input, context);
    case "nudgeLeft":
      return nudged(input, context, -step, 0);
    case "nudgeRight":
      return nudged(input, context, step, 0);
    case "nudgeUp":
      return nudged(input, context, 0, -step);
    case "nudgeDown":
      return nudged(input, context, 0, step);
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
  return run(input, command, context, event.mods);
}

function withoutBase(state: Interaction, note: NoteId): Interaction {
  return state.kind === "marquee" && state.base.includes(note)
    ? { ...state, base: state.base.filter((id) => id !== note) }
    : state;
}

function removed(input: Input, note: NoteId): Step {
  const selection = without(input.selection, note);
  const interaction = withoutBase(input.interaction, note);
  const pruned =
    selection === input.selection && interaction === input.interaction
      ? input
      : { ...input, selection, interaction };
  const ends =
    (interaction.kind === "editing" && interaction.note === note) ||
    (interaction.kind === "draggingCards" && interaction.cards.some((card) => card.note === note));
  return ends ? leave(pruned) : unchanged(pruned);
}

export function step(input: Input, event: InputEvent, context: Context): Step {
  const next = stepped(input, event, context);
  const drag = next.state.interaction;
  return drag.kind === "draggingCards" && next.state.view !== input.view
    ? { state: follow(next.state, drag, drag.pointer, context).state, effects: next.effects }
    : next;
}

function stepped(input: Input, event: InputEvent, context: Context): Step {
  const state = input.interaction;
  switch (event.type) {
    case "pressed":
      return press(input, event);
    case "moved":
      return move(input, event.at, event.buttons, context);
    case "scrolled":
      return scroll(input, event);
    case "keyDown":
      return keyDown(input, event, context);
    case "keyUp":
      return event.code === "Space"
        ? { state: { ...input, space: false }, effects: [] }
        : unchanged(input);
    case "doubleClicked":
      return edit(input, event.note);
    case "editorKept":
      return state.kind === "editing" && state.note === event.note
        ? unchanged(input)
        : rest(input, { kind: "editing", note: event.note });
    case "escape":
    case "cancelled":
      return leave(input);
    case "blur": {
      const left = leave(input);
      return { state: { ...left.state, space: false }, effects: left.effects };
    }
    case "deselected":
      return { state: { ...input, selection: NOTHING_SELECTED }, effects: [] };
    case "boardReplaced": {
      const left = leave(input);
      return {
        state: { ...left.state, view: opened(event.view), selection: NOTHING_SELECTED },
        effects: left.effects,
      };
    }
    case "glideStopped":
      return withView(input, event.view);
    case "editorBlurred":
      return state.kind === "editing" && state.note === event.note
        ? leave(input)
        : unchanged(input);
    case "noteRemoved":
      return removed(input, event.note);
    default:
      return unreachable(event);
  }
}

const NOT_DRAGGED = null;

export function draggedBy(interaction: Interaction, note: NoteId): Point | null {
  return interaction.kind === "draggingCards" &&
    interaction.cards.some((card) => card.note === note)
    ? interaction.offset
    : NOT_DRAGGED;
}

export function isLanding(interaction: Interaction, section: SectionId): boolean {
  return interaction.kind === "draggingCards" && interaction.landing.includes(section);
}
