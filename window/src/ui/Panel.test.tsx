import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeBoard } from "../domain/types";
import { useApp } from "../state/store";
import { Panel } from "./Panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollTo ??= () => {};
globalThis.IntersectionObserver ??= class implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = "";
  readonly scrollMargin = "";
  readonly thresholds: readonly number[] = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
};

const boardWith = (name: string, id: string) =>
  normalizeBoard({
    name,
    cards: {
      [id]: { x: 0, y: 0, tags: ["idea"], title: `${name} note`, body: "Words.", source: "" },
    },
  } as never);

function Shell() {
  const shown = useApp((state) => state.board !== null && state.open !== null);
  return shown ? <Panel /> : null;
}

let close = () => {};
afterEach(() => close());

function opened(full = false) {
  useApp.setState({
    status: "ready",
    boardId: "A",
    board: boardWith("A", "a1"),
    open: { type: "card", id: "a1" },
    fullScreen: full,
    preview: false,
    noteTrail: [],
  } as never);
  const place = document.createElement("div");
  document.body.append(place);
  const root = createRoot(place);
  act(() => root.render(<Shell />));
  close = () => {
    act(() => root.unmount());
    place.remove();
  };
  return place;
}

describe("the panel with a note open", () => {
  for (const full of [false, true]) {
    it(`survives another board opening${full ? ", full screen" : ""}`, () => {
      const place = opened(full);
      expect(place.querySelector(".note-title")).not.toBeNull();
      act(() =>
        useApp.setState({ boardId: "B", board: boardWith("B", "b1"), open: null } as never),
      );
      expect(place.querySelector(".panel")).toBeNull();
    });

    it(`survives the board changing before the open note is let go${full ? ", full screen" : ""}`, () => {
      const place = opened(full);
      act(() => useApp.setState({ boardId: "B", board: boardWith("B", "b1") } as never));
      expect(place.querySelector(".note-title")).toBeNull();
      act(() => useApp.setState({ open: { type: "card", id: "b1" } } as never));
      expect((place.querySelector(".note-title") as HTMLTextAreaElement).value).toBe("B note");
    });
  }

  it("survives the open board going away", () => {
    const place = opened();
    act(() => useApp.setState({ boardId: null, board: null } as never));
    expect(place.querySelector(".panel")).toBeNull();
  });
});
