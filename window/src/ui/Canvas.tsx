import type { DragEvent, MouseEvent } from "react";
import { useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { area } from "../domain/geometry";
import type { Board, View } from "../domain/types";
import {
  addPictures,
  open,
  openBoardCard,
  picturesIn,
  select,
  setEditing,
  toggleFilterTag,
  toggleSelected,
} from "../state/actions";
import { currentBoard, useApp } from "../state/store";
import { getView, setView, subscribeView } from "../state/view";
import { addNote } from "./adding";
import { CardView } from "./CardView";
import { hideCanvasMenu, showCanvasMenu } from "./canvasMenuState";
import { useCanvasGestures } from "./gestures";
import { SectionFrame } from "./SectionFrame";
import { SnapGuides } from "./SnapGuides";
import { reveal, setCanvasElement, toWorld, zoomAt } from "./viewport";

const DOT_STEP = 26;
const DOT_MARGIN = 80;

const REST = 160;

const OPEN_DELAY = 260;

export function Canvas() {
  const cardIds = useApp(
    useShallow((state) => (state.board ? Object.keys(state.board.cards) : [])),
  );
  const sectionIds = useApp(
    useShallow((state) => {
      const sections: Board["sections"] = state.board?.sections ?? {};
      return Object.keys(sections).sort((a, b) => {
        const first = sections[a];
        const second = sections[b];
        return first && second ? area(second) - area(first) : 0;
      });
    }),
  );
  const layout = useApp((state) => state.layout);
  const element = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const scaled = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const { handlers, justDragged, dragEndedAt, box } = useCanvasGestures(hideCanvasMenu);

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    setCanvasElement(node);
    let paintedZoom = getView().zoom;
    let zoomRest: number | undefined;
    const paint = () => {
      if (scaled.current) scaled.current.style.transform = `scale(${paintedZoom})`;
      scaled.current?.style.setProperty("--inverse-zoom", String(1 / paintedZoom));
    };
    const place = (view: View) => {
      if (world.current)
        world.current.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom / paintedZoom})`;
    };
    const repaint = () => {
      if (node.classList.contains("gliding")) {
        zoomRest = window.setTimeout(repaint, REST);
        return;
      }
      const view = getView();
      paintedZoom = view.zoom;
      paint();
      place(view);
      if (world.current) world.current.style.willChange = "auto";
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (world.current) world.current.style.willChange = "";
        }),
      );
    };
    const show = (view: View) => {
      place(view);
      if (view.zoom !== paintedZoom) {
        window.clearTimeout(zoomRest);
        zoomRest = window.setTimeout(repaint, REST);
      }
      const step = DOT_STEP * view.zoom;
      const shift = (offset: number) => (((offset + DOT_MARGIN) % step) + step) % step;
      if (dots.current) {
        dots.current.style.display = view.zoom < 0.25 ? "none" : "";
        dots.current.style.backgroundSize = `${step}px ${step}px`;
        dots.current.style.transform = `translate(${shift(view.x)}px, ${shift(view.y)}px)`;
      }
    };
    paint();
    show(getView());
    const stopShowing = subscribeView(show);
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest("textarea")) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey)
        return zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.01));
      const current = getView();
      setView({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", onWheel);
      stopShowing();
      window.clearTimeout(zoomRest);
      setCanvasElement(null);
    };
  }, []);

  function onClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (justDragged.current || target.closest("button, a, input, textarea, select, [data-no-drag]"))
      return;
    window.clearTimeout(openTimer.current);
    const card = target.closest<HTMLElement>("[data-card]")?.dataset.card;
    const section = target.closest<HTMLElement>("[data-section]")?.dataset.section;
    const tag = target.closest<HTMLElement>("[data-tag]")?.dataset.tag;
    if (tag && event.altKey) {
      toggleFilterTag(tag);
    } else if (card && event.shiftKey) {
      toggleSelected(card);
      open(null);
    } else if (card) {
      select([card]);
      openTimer.current = window.setTimeout(() => {
        open({ type: "card", id: card });
        window.setTimeout(() => reveal(card), 0);
      }, OPEN_DELAY);
    } else if (section) {
      openTimer.current = window.setTimeout(
        () => open({ type: "section", id: section }),
        OPEN_DELAY,
      );
    } else if (!event.shiftKey) {
      select([]);
      setEditing(null);
      open(null);
    }
  }

  function onDoubleClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, textarea, select, [data-no-drag], [data-section]"))
      return;
    window.clearTimeout(openTimer.current);
    const card = target.closest<HTMLElement>("[data-card]")?.dataset.card;
    if (card) {
      if (currentBoard().cards[card]?.kind === "board") void openBoardCard(card);
      else setEditing(card);
      return;
    }
    const at = toWorld(event.clientX, event.clientY);
    addNote(at);
  }

  function onContextMenu(event: MouseEvent) {
    event.preventDefault();
    const target = event.target as HTMLElement;
    if (performance.now() - dragEndedAt.current < 400 || target.closest("input, textarea")) return;
    window.clearTimeout(openTimer.current);
    const screen = { x: event.clientX, y: event.clientY };
    const card = target.closest<HTMLElement>("[data-card]")?.dataset.card;
    const section = target.closest<HTMLElement>("[data-section]")?.dataset.section;
    if (card) showCanvasMenu(screen, { type: "card", id: card });
    else if (section) showCanvasMenu(screen, { type: "section", id: section });
    else showCanvasMenu(screen, { type: "canvas", at: toWorld(event.clientX, event.clientY) });
  }

  function onDrop(event: DragEvent) {
    const pictures = picturesIn(event.dataTransfer.files);
    if (!pictures.length) return;
    event.preventDefault();
    const at = toWorld(event.clientX, event.clientY);
    void addPictures(pictures, at.x - 170, at.y - 40);
  }

  return (
    <div
      ref={element}
      className="canvas"
      {...handlers}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <div ref={dots} className="dots" />
      <div ref={world} className="world" data-layout={layout}>
        <div ref={scaled} className="world-scale">
          {sectionIds.map((id, index) => (
            <SectionFrame key={id} id={id} depth={index + 1} />
          ))}
          {cardIds.map((id) => (
            <CardView key={id} id={id} />
          ))}
        </div>
      </div>
      <SnapGuides />
      {box && (
        <div
          className="selection-box"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
        />
      )}
    </div>
  );
}
