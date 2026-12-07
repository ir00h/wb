import { describe, expect, it } from "vitest";
import type { Press, Target } from "./presses";
import { GESTURES, gestureWords, INTENTS, intentOfPress } from "./presses";

const press = (more: Partial<Press> = {}): Press => ({
  button: "primary",
  space: false,
  meta: false,
  alt: false,
  shift: false,
  ...more,
});
const TARGETS: Target[] = [
  "card",
  "editing-card",
  "card-resize",
  "edge",
  "section-title",
  "section-body",
  "empty",
  "control",
];

describe("what a press on the canvas becomes", () => {
  it("moves a card, copies it with ⌥, drags its note out with ⌘ and leaves ⇧ to the click", () => {
    expect(intentOfPress("card", press())).toBe("move");
    expect(intentOfPress("card", press({ alt: true }))).toBe("copy");
    expect(intentOfPress("card", press({ meta: true }))).toBe("drag-out");
    expect(intentOfPress("card", press({ meta: true, alt: true }))).toBe("drag-out");
    expect(intentOfPress("card", press({ shift: true }))).toBe("select");
  });

  it("keeps ⌘ for the editor on a note being written in", () => {
    expect(intentOfPress("editing-card", press({ meta: true }))).toBe("move");
    expect(intentOfPress("editing-card", press({ alt: true }))).toBe("copy");
  });

  it("pans with the right button or Space held, wherever the press is", () => {
    for (const target of TARGETS) {
      expect(intentOfPress(target, press({ button: "secondary" })), target).toBe("pan");
      expect(intentOfPress(target, press({ space: true, meta: true })), target).toBe("pan");
    }
  });

  it("moves a section by its title or inside, and draws the box with ⇧ inside it or on the empty canvas", () => {
    expect(intentOfPress("section-title", press())).toBe("move");
    expect(intentOfPress("section-title", press({ shift: true }))).toBe("move");
    expect(intentOfPress("section-body", press())).toBe("move");
    expect(intentOfPress("section-body", press({ shift: true }))).toBe("box");
    expect(intentOfPress("empty", press({ shift: true }))).toBe("box");
    expect(intentOfPress("empty", press())).toBe("pan");
  });

  it("resizes from an edge or a picture corner, and leaves controls and other buttons alone", () => {
    expect(intentOfPress("edge", press({ meta: true }))).toBe("resize");
    expect(intentOfPress("card-resize", press())).toBe("resize");
    expect(intentOfPress("control", press({ meta: true }))).toBe("none");
    expect(intentOfPress("card", press({ button: "other" }))).toBe("none");
  });

  it("has an answer for every target with every modifier", () => {
    for (const target of TARGETS) {
      for (let bits = 0; bits < 16; bits++) {
        const held = press({
          space: !!(bits & 1),
          meta: !!(bits & 2),
          alt: !!(bits & 4),
          shift: !!(bits & 8),
        });
        expect(INTENTS.some((row) => row.intent === intentOfPress(target, held))).toBe(true);
      }
    }
  });
});

describe("the gestures in the list of keys", () => {
  it("are worded from the rows that do them", () => {
    expect(gestureWords("pan")).toBe("Drag empty space, Space-drag or right-drag");
    expect(gestureWords("select-more")).toBe("⇧-click or ⇧-drag");
    expect(gestureWords("drag-out")).toBe("⌘-drag a card or its grip");
  });

  it("each have a row", () => {
    for (const { id } of GESTURES)
      expect(
        INTENTS.some((row) => row.shown?.gesture === id),
        id,
      ).toBe(true);
  });
});
