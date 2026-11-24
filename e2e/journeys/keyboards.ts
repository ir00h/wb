import assert from "node:assert/strict";
import { launchGarden } from "../board-page.ts";
import type { Journey, Key, Modifier, RunningApp } from "../driver.ts";

const WAIT = { timeout: 3_000 };

type LayoutKey = {
  readonly key: Key;
  readonly modifiers: readonly Modifier[];
  readonly characters: string;
  readonly unmodified: string;
};

const GERMAN_QUESTION_MARK: LayoutKey = {
  key: "Minus",
  modifiers: ["Shift"],
  characters: "?",
  unmodified: "?",
};
const GERMAN_UNDERSCORE: LayoutKey = {
  key: "Slash",
  modifiers: ["Shift"],
  characters: "_",
  unmodified: "_",
};
const GERMAN_COMMAND_PLUS: LayoutKey = {
  key: "BracketRight",
  modifiers: ["Meta"],
  characters: "+",
  unmodified: "+",
};
const GERMAN_COMMAND_MINUS: LayoutKey = {
  key: "Slash",
  modifiers: ["Meta"],
  characters: "-",
  unmodified: "-",
};
const GERMAN_SHIFT_ONE: LayoutKey = {
  key: "Digit1",
  modifiers: ["Shift"],
  characters: "!",
  unmodified: "!",
};
const FRENCH_COMMAND_A: LayoutKey = {
  key: "KeyQ",
  modifiers: ["Meta"],
  characters: "a",
  unmodified: "a",
};
const FRENCH_COMMAND_ZERO: LayoutKey = {
  key: "Digit0",
  modifiers: ["Meta"],
  characters: "à",
  unmodified: "à",
};

function typeOn(app: RunningApp, pressed: LayoutKey): Promise<void> {
  const { key, ...options } = pressed;
  return app.press(key, options);
}

function zoomShown(app: RunningApp): Promise<string | null> {
  return app.evaluate(() => document.querySelector("[data-zoom-level]")?.textContent ?? null);
}

async function zoomReads(app: RunningApp, percent: string): Promise<void> {
  await app.waitFor(
    (wanted) =>
      document.querySelector("[data-zoom-level]")?.textContent === wanted &&
      !document.querySelector(".canvas")?.classList.contains("gliding"),
    WAIT,
    percent,
  );
}

async function listIs(app: RunningApp, open: boolean): Promise<void> {
  await app.waitFor(
    (wanted) => (document.querySelector("[data-shortcut-list]") !== null) === wanted,
    WAIT,
    open,
  );
}

function ringed(app: RunningApp): Promise<number> {
  return app.evaluate(() => document.querySelectorAll("[data-ring]").length);
}

export const keyboards: Journey = {
  name: "the keys printed on a German and a French keyboard",
  async run(driver) {
    const { app } = await launchGarden(driver);

    await typeOn(app, GERMAN_QUESTION_MARK);
    await listIs(app, true);
    await typeOn(app, GERMAN_QUESTION_MARK);
    await listIs(app, false);
    await typeOn(app, GERMAN_UNDERSCORE);
    await typeOn(app, GERMAN_COMMAND_PLUS);
    await zoomReads(app, "125%");
    assert.equal(
      await app.evaluate(() => document.querySelector("[data-shortcut-list]") !== null),
      false,
      "the German key right of the period opened the list of keys",
    );
    await typeOn(app, GERMAN_SHIFT_ONE);
    await app.waitFor(
      () =>
        document.querySelector("[data-zoom-level]")?.textContent !== "125%" &&
        !document.querySelector(".canvas")?.classList.contains("gliding"),
      WAIT,
    );
    await typeOn(app, FRENCH_COMMAND_ZERO);
    await zoomReads(app, "100%");
    await typeOn(app, GERMAN_COMMAND_MINUS);
    await zoomReads(app, "80%");
    await typeOn(app, FRENCH_COMMAND_ZERO);
    await zoomReads(app, "100%");

    assert.equal(await ringed(app), 0);
    await typeOn(app, FRENCH_COMMAND_A);
    await app.waitFor(() => document.querySelectorAll("[data-ring]").length === 4, WAIT);
    assert.equal(await zoomShown(app), "100%");
    await app.quit();
  },
};
