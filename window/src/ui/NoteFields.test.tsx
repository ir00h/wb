import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useApp } from "../state/store";
import { NoteFields, NoteTitle } from "./NoteFields";
import type { NoteBodyHandle } from "./noteBody";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ended = vi.hoisted(() => [] as string[]);
vi.mock("../state/noteSession", () => ({ onSessionEnd: (id: string) => void ended.push(id) }));

describe("a note’s fields", () => {
  function fields(props: Partial<Parameters<typeof NoteFields>[0]> = {}) {
    ended.length = 0;
    useApp.setState({
      board: { cards: { n1: { title: "A note", body: "Some words.", tags: [] } } } as never,
    });
    const place = document.createElement("div");
    const outside = document.createElement("button");
    document.body.append(place, outside);
    const root = createRoot(place);
    act(() => root.render(<NoteFields id="n1" variant="panel" source {...props} />));
    return {
      place,
      outside,
      close: () => {
        act(() => root.unmount());
        place.remove();
        outside.remove();
      },
    };
  }

  it("end their editing session once the focus leaves both, not when it moves between them", () => {
    const { place, outside, close } = fields();
    const [title, body] = place.querySelectorAll("textarea");
    if (!title || !body) throw new Error("no fields");
    act(() => title.focus());
    act(() => body.focus());
    expect(ended).toEqual([]);
    act(() => outside.focus());
    expect(ended).toEqual(["n1"]);
    close();
    expect(ended).toEqual(["n1"]);
  });

  it("end the session when they go away while written in", () => {
    const { place, close } = fields();
    act(() => place.querySelector("textarea")?.focus());
    close();
    expect(ended).toEqual(["n1"]);
  });

  it("draw a version read-only, with nothing to write in", () => {
    const { place, close } = fields({
      readOnly: true,
      shown: { title: "Older title", body: "- an item" },
    });
    expect(place.querySelector("textarea")).toBeNull();
    expect(place.querySelector(".note-title")?.textContent).toBe("Older title");
    expect(place.querySelector("li")?.textContent).toBe("an item");
    close();
  });
});

function title(value: string, caret: number) {
  const asked: (string | undefined)[] = [];
  const titles: string[] = [];
  const body = createRef<NoteBodyHandle>() as { current: NoteBodyHandle | null };
  body.current = { focusStart: (words) => void asked.push(words) };
  const place = document.createElement("div");
  document.body.append(place);
  const root = createRoot(place);
  act(() =>
    root.render(
      <NoteTitle
        className="note-title"
        value={value}
        body={body}
        onChange={(text) => titles.push(text)}
      />,
    ),
  );
  const field = place.querySelector("textarea");
  if (!field) throw new Error("no textarea");
  field.focus();
  field.setSelectionRange(caret, caret);
  const press = (key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    act(() => void field.dispatchEvent(event));
    return event.defaultPrevented;
  };
  return {
    asked,
    titles,
    press,
    close: () => {
      act(() => root.unmount());
      place.remove();
    },
  };
}

describe("a note’s title", () => {
  it("goes on to the start of the body with Enter, taking the words after the caret along", () => {
    const field = title("Shopping list", 8);
    expect(field.press("Enter")).toBe(true);
    expect(field.titles).toEqual(["Shopping"]);
    expect(field.asked).toEqual(["list"]);
    field.close();
  });

  it("goes on with Enter at its end, changing nothing", () => {
    const field = title("Done", 4);
    expect(field.press("Enter")).toBe(true);
    expect(field.titles).toEqual([]);
    expect(field.asked).toEqual([undefined]);
    field.close();
  });

  it("goes on with ArrowDown only from its very end", () => {
    const middle = title("Some title", 3);
    expect(middle.press("ArrowDown")).toBe(false);
    expect(middle.asked).toEqual([]);
    middle.close();
    const end = title("Some title", 10);
    expect(end.press("ArrowDown")).toBe(true);
    expect(end.asked).toEqual([undefined]);
    end.close();
  });

  it("selects its words once when it opens, so typing on adds to what was typed", () => {
    const place = document.createElement("div");
    document.body.append(place);
    const root = createRoot(place);
    const show = (value: string) =>
      act(() =>
        root.render(
          <NoteTitle
            className="card-title"
            value={value}
            body={createRef()}
            autoFocus
            autoSelect
            onChange={() => undefined}
          />,
        ),
      );
    show("Plant list");
    const field = place.querySelector("textarea");
    if (!field) throw new Error("no textarea");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 10]);
    field.setRangeText("P", 0, 10, "end");
    show("P");
    field.setRangeText("l", 1, 1, "end");
    show("Pl");
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 2]);
    act(() => root.unmount());
    place.remove();
  });

  it("leaves Enter to an input method composing a word, and ⌘Enter to the window", () => {
    const field = title("Kana", 2);
    expect(field.press("Enter", { isComposing: true })).toBe(false);
    expect(field.press("Enter", { metaKey: true })).toBe(false);
    expect(field.asked).toEqual([]);
    field.close();
  });
});
