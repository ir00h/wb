import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { NoteId } from "../bindings/NoteId";
import type { Button, Context, Focus, Mods, Target } from "../domain/interaction";
import { boundsOf, type Layout, NOTHING_HELD } from "../domain/layout";
import { layoutEngine } from "../domain/layoutEngine";
import { between, glideShare, type Point, type View } from "../domain/view";
import { input, shownBoard, useWindow } from "../state/store";
import { CardView } from "./CardView";
import { SectionFrame } from "./SectionFrame";
import { SelectionBar, SelectionBox, SelectionRings } from "./Selection";

const DOT_STEP = 26;
const DOT_MARGIN = 80;
const DOTS_HIDDEN_BELOW = 0.25;
const ZOOM_REST_MS = 160;
const GLIDE_MOTION_MS = 380;
const TOOLBAR = '[role="toolbar"]';
const CONTROLS = "button, a, input, textarea, select, [contenteditable], [data-no-drag]";

const BUTTON_BITS: readonly (readonly [Button, number])[] = [
  ["primary", 1],
  ["secondary", 2],
  ["other", 4],
];

function buttonOf(code: number): Button {
  return code === 0 ? "primary" : code === 2 ? "secondary" : "other";
}

function buttonsOf(bits: number): readonly Button[] {
  return BUTTON_BITS.filter(([, bit]) => (bits & bit) !== 0).map(([button]) => button);
}

function modsOf(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): Mods {
  return { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
}

function targetOf(element: EventTarget | null): Target {
  if (!(element instanceof Element)) {
    return "empty";
  }
  if (element.closest("textarea") !== null) {
    return "text";
  }
  if (element.closest(TOOLBAR) !== null) {
    return "tool";
  }
  if (element.closest("[data-card].editing") !== null) {
    return "editingCard";
  }
  if (element.closest(CONTROLS) !== null) {
    return "control";
  }
  if (element.closest("[data-card]") !== null) {
    return "card";
  }
  return element.closest("[data-section]") !== null ? "sectionTitle" : "empty";
}

function focusOf(element: EventTarget | null): Focus {
  if (!(element instanceof HTMLElement)) {
    return "canvas";
  }
  if (element.isContentEditable || element.closest("input, textarea, select") !== null) {
    return "text";
  }
  return element.closest('button, a, [role="menu"]') !== null ? "control" : "canvas";
}

function onDevicePixels(offset: number): number {
  return Math.round(offset * devicePixelRatio) / devicePixelRatio;
}

function dotShift(offset: number, step: number): number {
  return (((offset + DOT_MARGIN) % step) + step) % step;
}

type Layers = {
  readonly world: RefObject<HTMLDivElement | null>;
  readonly scaled: RefObject<HTMLDivElement | null>;
  readonly dots: RefObject<HTMLDivElement | null>;
  readonly rings: RefObject<HTMLDivElement | null>;
};

function useViewPainter({ world, scaled, dots, rings }: Layers): void {
  useLayoutEffect(() => {
    let painted = useWindow.getState().input.view.zoom;
    let shown = useWindow.getState().input.view;
    let glide: { readonly from: View; readonly to: View; readonly started: number } | null = null;
    let frame = 0;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const place = (view: View) => {
      if (world.current !== null) {
        world.current.style.transform = `translate(${onDevicePixels(view.x)}px, ${onDevicePixels(view.y)}px) scale(${view.zoom / painted})`;
      }
    };
    const paint = () => {
      if (scaled.current !== null) {
        scaled.current.style.transform = `scale(${painted})`;
        scaled.current.style.setProperty("--inverse-zoom", String(1 / painted));
      }
    };
    const draw = (view: View) => {
      shown = view;
      place(view);
      const ringed = rings.current;
      if (ringed !== null) {
        ringed.style.setProperty("--view-x", String(onDevicePixels(view.x)));
        ringed.style.setProperty("--view-y", String(onDevicePixels(view.y)));
        ringed.style.setProperty("--zoom", String(view.zoom));
      }
      const layer = dots.current;
      if (layer !== null) {
        const step = DOT_STEP * view.zoom;
        layer.style.display = view.zoom < DOTS_HIDDEN_BELOW ? "none" : "";
        layer.style.backgroundSize = `${step}px ${step}px`;
        layer.style.transform = `translate(${dotShift(view.x, step)}px, ${dotShift(view.y, step)}px)`;
      }
    };
    const glideFrame = (now: number) => {
      if (glide === null) {
        return;
      }
      const progress = Math.min(1, Math.max(0, (now - glide.started) / GLIDE_MOTION_MS));
      draw(between(glide.from, glide.to, glideShare(progress)));
      if (progress < 1) {
        frame = requestAnimationFrame(glideFrame);
      } else {
        glide = null;
      }
    };
    const repaint = () => {
      if (useWindow.getState().gliding || glide !== null) {
        rest = setTimeout(repaint, ZOOM_REST_MS);
        return;
      }
      painted = shown.zoom;
      paint();
      place(shown);
    };
    const show = (view: View) => {
      cancelAnimationFrame(frame);
      if (useWindow.getState().gliding) {
        glide = { from: shown, to: view, started: performance.now() };
        frame = requestAnimationFrame(glideFrame);
      } else {
        glide = null;
        draw(view);
      }
      if (view.zoom !== painted) {
        clearTimeout(rest);
        rest = setTimeout(repaint, ZOOM_REST_MS);
      }
    };
    paint();
    draw(shown);
    const stop = useWindow.subscribe((state, before) => {
      if (state.input.view !== before.input.view) {
        show(state.input.view);
      } else if (before.gliding && !state.gliding && glide !== null) {
        cancelAnimationFrame(frame);
        glide = null;
        input({ type: "glideStopped", view: shown });
      }
    });
    return () => {
      stop();
      clearTimeout(rest);
      cancelAnimationFrame(frame);
    };
  }, [world, scaled, dots, rings]);
}

function useWindowInput(canvas: RefObject<HTMLElement | null>, context: () => Context): void {
  useLayoutEffect(() => {
    const node = canvas.current;
    if (node === null) {
      return;
    }
    const pointAt = (clientX: number, clientY: number): Point => {
      const box = node.getBoundingClientRect();
      return { x: clientX - box.left, y: clientY - box.top };
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const handled = input(
        {
          type: "keyDown",
          code: event.code,
          mods: modsOf(event),
          focus: focusOf(event.target),
          repeat: event.repeat,
        },
        context(),
      );
      if (handled) {
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      input({ type: "keyUp", code: event.code });
    };
    const onBlur = () => {
      input({ type: "blur" });
    };
    const onWheel = (event: WheelEvent) => {
      const target = targetOf(event.target);
      if (target === "text") {
        return;
      }
      event.preventDefault();
      input({
        type: "scrolled",
        at: pointAt(event.clientX, event.clientY),
        dx: event.deltaX,
        dy: event.deltaY,
        mods: modsOf(event),
        target,
      });
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      node.removeEventListener("wheel", onWheel);
    };
  }, [canvas, context]);
}

function Strays({ names }: { names: readonly string[] }) {
  if (names.length === 0) {
    return null;
  }
  return (
    <aside className="strays" data-strays>
      {names.length === 1
        ? "A file without an id is not shown: "
        : "Files without an id are not shown: "}
      {names.map((name, index) => (
        <span key={name}>
          {index > 0 && ", "}
          <b>{name}</b>
        </span>
      ))}
    </aside>
  );
}

function BoardProblem({ problem }: { problem: string | null }) {
  if (problem === null) {
    return null;
  }
  return (
    <div className="board-problem" role="alert" data-board-problem>
      <b>This board cannot be read right now.</b> {problem} The cards shown are the last ones that
      could be read, and they come back up to date by themselves.
    </div>
  );
}

type Props = {
  readonly snapshot: BoardSnapshot;
  readonly problem: string | null;
};

export function Canvas({ snapshot, problem }: Props) {
  const heights = useWindow((state) => state.heights);
  const sessions = useWindow((state) => state.sessions);
  const placing = useWindow((state) => state.placing);
  const panning = useWindow((state) => state.input.interaction.kind === "panning");
  const moving = useWindow((state) => state.input.interaction.kind === "draggingCards");
  const space = useWindow((state) => state.input.space);
  const gliding = useWindow((state) => state.gliding);
  const shown = useMemo(
    () => shownBoard(snapshot, sessions, placing),
    [snapshot, sessions, placing],
  );
  const lastDrawn = useRef<Layout | null>(null);
  const placed = useMemo(
    () =>
      moving && lastDrawn.current !== null
        ? lastDrawn.current
        : layoutEngine.arrange(shown, heights, NOTHING_HELD),
    [shown, heights, moving],
  );
  lastDrawn.current = placed;
  const bounds = useMemo(() => boundsOf(placed), [placed]);
  const cards = useMemo(() => new Map(shown.notes.map((note) => [note.id, note])), [shown]);

  const canvas = useRef<HTMLElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const scaled = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLDivElement>(null);
  const rings = useRef<HTMLDivElement>(null);
  const placedNow = useRef({ bounds, cards: placed.cards, frames: placed.frames });
  placedNow.current = { bounds, cards: placed.cards, frames: placed.frames };
  const context = useMemo(
    () => (): Context => ({
      viewport: {
        width: canvas.current?.clientWidth ?? 0,
        height: canvas.current?.clientHeight ?? 0,
      },
      bounds: placedNow.current.bounds,
      cards: placedNow.current.cards,
      frames: placedNow.current.frames,
    }),
    [],
  );
  const notes = useMemo(() => placed.cards.map((placement) => placement.note), [placed]);
  const layers = useMemo(() => ({ world, scaled, dots, rings }), []);
  useViewPainter(layers);
  useWindowInput(canvas, context);

  const pointAt = (event: PointerEvent): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const cardOf = (element: EventTarget | null): NoteId | null => {
    const id =
      element instanceof Element ? element.closest("[data-card]")?.getAttribute("data-card") : null;
    return shown.notes.find((note) => note.id === id)?.id ?? null;
  };
  const onPointerDown = (event: PointerEvent) => {
    input({
      type: "pressed",
      at: pointAt(event),
      button: buttonOf(event.button),
      target: targetOf(event.target),
      mods: modsOf(event),
      card: cardOf(event.target),
    });
  };
  const onPointerMove = (event: PointerEvent) => {
    input({ type: "moved", at: pointAt(event), buttons: buttonsOf(event.buttons) }, context());
    const element = event.currentTarget;
    const kind = useWindow.getState().input.interaction.kind;
    if (
      (kind === "panning" || kind === "marquee" || kind === "draggingCards") &&
      !element.hasPointerCapture(event.pointerId)
    ) {
      element.setPointerCapture(event.pointerId);
    }
  };
  const onCancel = () => {
    input({ type: "cancelled" });
  };
  const onDoubleClick = (event: MouseEvent) => {
    const card = cardOf(event.target);
    if (card !== null) {
      input({ type: "doubleClicked", note: card });
    }
  };
  const onContextMenu = (event: MouseEvent) => {
    if (targetOf(event.target) !== "text") {
      event.preventDefault();
    }
  };

  const classes = [
    "canvas",
    problem === null ? "" : "stale",
    panning ? "panning" : "",
    moving ? "moving" : "",
    space ? "space-pan" : "",
    gliding ? "gliding" : "",
  ]
    .filter((name) => name !== "")
    .join(" ");

  return (
    <main
      ref={canvas}
      className={classes}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerMove}
      onPointerCancel={onCancel}
      onLostPointerCapture={onCancel}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <div ref={dots} className="dots" />
      <div ref={world} className="world" data-layout={placed.settled ? "settled" : "estimated"}>
        <div ref={scaled} className="world-scale">
          {placed.frames.map((frame) => (
            <SectionFrame key={frame.section.id} frame={frame} />
          ))}
          {placed.cards.map((placement) => {
            const card = cards.get(placement.note);
            return card === undefined ? null : (
              <CardView key={card.id} card={card} placement={placement} hues={snapshot.tags} />
            );
          })}
        </div>
      </div>
      <div ref={rings} className="selection-rings">
        <SelectionRings cards={placed.cards} />
      </div>
      <SelectionBox />
      <SelectionBar notes={notes} />
      <Strays names={snapshot.strays} />
      <BoardProblem problem={problem} />
    </main>
  );
}
