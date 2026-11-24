import assert from "node:assert/strict";
import { join } from "node:path";
import { type Box, centreOf, launchGarden } from "../board-page.ts";
import type { Journey, Key, Point, PointerOptions, RunningApp } from "../driver.ts";
import { describe, isSharp, readSharpness, viewAtRest, watchView } from "../sharpness.ts";

const CARD_WIDTH = 236;
const DRAG_STEPS = 8;
const CLOSE = 0.5;

type Shown = {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  readonly painted: boolean;
};

function readView(): Shown | null {
  const matrix = (selector: string) => {
    const element = document.querySelector(selector);
    return element === null ? null : new DOMMatrix(getComputedStyle(element).transform);
  };
  const world = matrix(".world");
  const scaled = matrix(".world-scale");
  if (world === null || scaled === null) {
    return null;
  }
  return { x: world.e, y: world.f, zoom: world.a * scaled.a, painted: world.a === 1 };
}

function boxOf(app: RunningApp, selector: string): Promise<Box> {
  return app.evaluate((wanted) => {
    const element = document.querySelector(wanted);
    if (element === null) {
      throw new Error(`nothing matches ${wanted}`);
    }
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, selector);
}

function near(actual: number, expected: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= CLOSE, `${what}: expected ${expected}, got ${actual}`);
}

async function viewIs(
  app: RunningApp,
  expected: { x?: number; y?: number; zoom: number },
): Promise<Shown> {
  const shown = await app
    .waitFor(
      (wanted, close) => {
        const matrix = (selector: string) => {
          const element = document.querySelector(selector);
          return element === null ? null : new DOMMatrix(getComputedStyle(element).transform);
        };
        const world = matrix(".world");
        const scaled = matrix(".world-scale");
        if (world === null || scaled === null || world.a !== 1) {
          return null;
        }
        const shown = { x: world.e, y: world.f, zoom: scaled.a, painted: true };
        const fits = (actual: number, value: number | undefined, within: number) =>
          value === undefined || Math.abs(actual - value) <= within;
        return fits(shown.x, wanted.x, close) &&
          fits(shown.y, wanted.y, close) &&
          fits(shown.zoom, wanted.zoom, 0.0005)
          ? shown
          : null;
      },
      { timeout: 5_000 },
      expected,
      CLOSE,
    )
    .catch(async (error: unknown) => {
      const now = await app.evaluate(readView);
      throw new Error(
        `the view never became ${JSON.stringify(expected)}; it is ${JSON.stringify(now)}\n${error}`,
      );
    });
  assert.ok(shown !== null);
  return shown;
}

async function controlAt(app: RunningApp, selector: string): Promise<Point> {
  const point = await centreOf(app, selector);
  const hit = await app.evaluate(
    (wanted, x, y) => document.elementFromPoint(x, y)?.matches(wanted) === true,
    selector,
    point.x,
    point.y,
  );
  assert.ok(hit, `${selector} is not under the pointer at ${point.x},${point.y}`);
  return point;
}

async function emptyPoint(app: RunningApp): Promise<Point> {
  const point = await app.evaluate(() => {
    const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
    if (canvas === undefined) {
      return null;
    }
    for (let y = canvas.bottom - 40; y > canvas.top + 40; y -= 20) {
      for (let x = canvas.right - 40; x > canvas.left + 40; x -= 20) {
        const under = document.elementFromPoint(x, y);
        if (
          under !== null &&
          under.closest('[data-card], [data-strays], button, [role="toolbar"]') === null
        ) {
          return { x, y };
        }
      }
    }
    return null;
  });
  assert.ok(point !== null, "the canvas has no empty point to press on");
  return point;
}

async function drag(app: RunningApp, from: Point, by: Point, options: PointerOptions = {}) {
  await app.pointer(from, "down", options);
  for (let step = 1; step <= DRAG_STEPS; step += 1) {
    await app.pointer(
      { x: from.x + (by.x * step) / DRAG_STEPS, y: from.y + (by.y * step) / DRAG_STEPS },
      "drag",
      options,
    );
  }
  await app.pointer({ x: from.x + by.x, y: from.y + by.y }, "up", options);
}

function editorText(app: RunningApp, card: string): Promise<string | null> {
  return app.evaluate(
    (selector) =>
      (document.querySelector(`${selector} [data-editor]`) as HTMLTextAreaElement | null)?.value ??
      null,
    card,
  );
}

function caretToEnd(card: string): null {
  const editor = document.querySelector(`${card} [data-editor]`);
  if (editor instanceof HTMLTextAreaElement) {
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }
  return null;
}

function gestureOfOnePinch(x: number, y: number, scale: number): null {
  const canvas = document.querySelector(".canvas");
  const fire = (type: string, value: number) => {
    const event = new UIEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      scale: { value },
      clientX: { value: x },
      clientY: { value: y },
    });
    canvas?.dispatchEvent(event);
  };
  fire("gesturestart", 1);
  fire("gesturechange", scale);
  fire("gestureend", scale);
  return null;
}

const TITLE_LEAST = 15;
const TITLE_MOST = 96;
const TITLE_INK = 14;
const TITLE_SHARE = 1 / 9;

function titlesAndWidths(): [number, number][] {
  return Array.from(document.querySelectorAll("[data-section-body]"), (frame) => [
    Number.parseFloat(getComputedStyle(frame.querySelector(".section-title") ?? frame).fontSize),
    (frame as HTMLElement).offsetWidth,
  ]);
}

function largestTitle(): number {
  return Math.max(
    ...Array.from(document.querySelectorAll(".section-title"), (title) =>
      Number.parseFloat(getComputedStyle(title).fontSize),
    ),
  );
}

async function textIsSharp(
  app: RunningApp,
  artifacts: string,
  after: string,
  name: string,
): Promise<void> {
  await viewAtRest(app, false);
  const reading = await readSharpness(app, artifacts, `pan-zoom-sharp-after-${name}`);
  assert.ok(
    isSharp(reading),
    `after ${after} the window shows the text blurred: ${describe(reading)}`,
  );
}

function keepNativeMenusAway(): null {
  window.addEventListener("contextmenu", (event) => event.preventDefault(), { capture: true });
  return null;
}

const interactionKind = () => document.querySelector(".canvas")?.className ?? "";

export const panZoom: Journey = {
  name: "the canvas pans and zooms with real pointer, wheel and key events",
  async run(driver, artifacts) {
    const { app, garden } = await launchGarden(driver);
    const card = `[data-card="${garden.notes.tomato}"]`;
    await viewIs(app, { x: 0, y: 0, zoom: 1 });
    await watchView(app);
    const start = await boxOf(app, card);
    assert.equal(await app.evaluate(largestTitle), 15, "section titles are 15 px at 100%");
    await app.snapshot(join(artifacts, "pan-zoom-before.png"));

    const checkbox = `[data-card="${garden.notes.peas}"] input[type="checkbox"]`;
    await app.wheel(await controlAt(app, checkbox), { dy: 40 });
    await viewIs(app, { x: 0, y: -40, zoom: 1 });
    await app.wheel(await controlAt(app, checkbox), { dy: -40 });
    await viewIs(app, { x: 0, y: 0, zoom: 1 });

    const empty = await emptyPoint(app);
    await drag(app, empty, { x: -150, y: -90 });
    await viewIs(app, { x: -150, y: -90, zoom: 1 });
    const dragged = await boxOf(app, card);
    near(dragged.x - start.x, -150, "a drag on empty space moves the card across");
    near(dragged.y - start.y, -90, "a drag on empty space moves the card down");
    assert.doesNotMatch(await app.evaluate(interactionKind), /panning/);

    await app.press("Space", { phase: "down" });
    await drag(app, await centreOf(app, card), { x: 60, y: 40 });
    await app.press("Space", { phase: "up" });
    await viewIs(app, { x: -90, y: -50, zoom: 1 });
    const editorOpened = await app.evaluate(() => document.querySelector("[data-editor]") !== null);
    assert.equal(editorOpened, false, "a Space-drag on a card pans and opens no editor");

    await drag(app, await centreOf(app, card), { x: -30, y: 25 }, { button: "right" });
    await viewIs(app, { x: -120, y: -25, zoom: 1 });

    await app.wheel(empty, { dx: 20, dy: 120 });
    await viewIs(app, { x: -140, y: -145, zoom: 1 });
    const scrolled = await boxOf(app, card);
    near(scrolled.y - start.y, -145, "a scroll moves the card by the scrolled distance");

    const anchor = empty;
    const pinchZoom = Math.exp(0.3);
    await app.evaluate(gestureOfOnePinch, anchor.x, anchor.y, pinchZoom);
    await app.wheel(anchor, { dy: -30, modifiers: ["Control"] });
    await viewIs(app, { zoom: pinchZoom });
    const zoomed = await boxOf(app, card);
    near(
      zoomed.x - anchor.x,
      (scrolled.x - anchor.x) * pinchZoom,
      "zooming keeps the point under the pointer in place across",
    );
    near(
      zoomed.y - anchor.y,
      (scrolled.y - anchor.y) * pinchZoom,
      "zooming keeps the point under the pointer in place down",
    );
    near(zoomed.width, CARD_WIDTH * pinchZoom, "the card is scaled by the zoom");
    await app.snapshot(join(artifacts, "pan-zoom-zoomed.png"));

    await app.press("Digit0", { modifiers: ["Meta"] });
    await viewIs(app, { zoom: 1 });
    near((await boxOf(app, card)).width, CARD_WIDTH, "⌘0 shows the card at 100%");

    await app.press("Equal", { modifiers: ["Meta"] });
    await viewIs(app, { zoom: 1.25 });
    await app.press("Minus", { modifiers: ["Meta"] });
    await app.press("Minus", { modifiers: ["Meta"] });
    await viewIs(app, { zoom: 0.8 });
    near((await boxOf(app, card)).width, CARD_WIDTH * 0.8, "⌘- zooms the card out");

    const far = 0.8 ** 6;
    for (let press = 0; press < 5; press += 1) {
      await app.press("Minus", { modifiers: ["Meta"] });
    }
    await viewIs(app, { zoom: far });
    for (const [title, width] of await app.evaluate(titlesAndWidths)) {
      const allowed = Math.min(
        TITLE_MOST,
        TITLE_INK / far,
        Math.max(TITLE_LEAST, width * TITLE_SHARE),
      );
      near(
        title,
        Math.max(TITLE_LEAST, allowed),
        `at ${Math.round(far * 100)}% a section title ${width} wide grows as far as its box allows`,
      );
    }

    await app.press("Digit1", { modifiers: ["Shift"] });
    const everything = await app.waitFor(
      () => {
        const world = document.querySelector(".world");
        const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
        if (world === null || canvas === undefined || document.querySelector(".gliding") !== null) {
          return null;
        }
        const boxes = Array.from(
          document.querySelectorAll("[data-card], [data-section-body]"),
          (element) => element.getBoundingClientRect(),
        );
        const inside = boxes.every(
          (box) =>
            box.left >= canvas.left &&
            box.top >= canvas.top &&
            box.right <= canvas.right &&
            box.bottom <= canvas.bottom,
        );
        return inside ? boxes.length : null;
      },
      { timeout: 5_000 },
    );
    assert.ok(
      everything !== null && everything > 4,
      "⇧1 brings every frame and card into the canvas",
    );
    await textIsSharp(app, artifacts, "⇧1", "fit");
    await app.wheel(await centreOf(app, `${card} .card-title`), {
      dy: -30,
      modifiers: ["Control"],
    });
    await textIsSharp(app, artifacts, "a pinch", "pinch");
    await app.press("Equal", { modifiers: ["Meta"] });
    await textIsSharp(app, artifacts, "⌘=", "zoom-in");
    for (let press = 0; press < 3; press += 1) {
      await app.press("Minus", { modifiers: ["Meta"] });
    }
    await textIsSharp(app, artifacts, "⌘- three times", "zoom-out");
    for (let press = 0; press < 4; press += 1) {
      await app.press("Minus", { modifiers: ["Meta"] });
    }
    await textIsSharp(app, artifacts, "⌘- to a quarter", "quarter");
    await app.press("Digit1", { modifiers: ["Shift"] });
    await textIsSharp(app, artifacts, "⇧1 again", "fit-again");

    const before = await app.evaluate(readView);
    await app.pointer(empty, "down");
    await app.pointer({ x: empty.x - 40, y: empty.y }, "drag");
    await app.waitFor(() => document.querySelector(".canvas.panning") !== null, { timeout: 2_000 });
    await app.press("Escape");
    const escaped = await app.evaluate(readView);
    await app.pointer({ x: empty.x - 140, y: empty.y - 60 }, "drag");
    await app.pointer({ x: empty.x - 140, y: empty.y - 60 }, "up");
    const after = await app.evaluate(readView);
    assert.ok(before !== null && escaped !== null && after !== null);
    assert.deepEqual(after, escaped, "after Escape the drag no longer pans");
    assert.doesNotMatch(await app.evaluate(interactionKind), /panning/);

    await app.press("Digit0", { modifiers: ["Meta"] });
    await viewIs(app, { zoom: 1 });
    await app.press("Equal", { modifiers: ["Meta"] });
    const steady = await viewIs(app, { zoom: 1.25 });
    await app.click(await centreOf(app, `${card} .card-title`), 2);
    await app.waitFor(
      (selector) => document.activeElement === document.querySelector(`${selector} [data-editor]`),
      { timeout: 3_000 },
      card,
    );
    await app.press("Space");
    const zoomKeys: readonly (readonly [Key, string])[] = [
      ["Equal", "⌘="],
      ["Minus", "⌘-"],
      ["Digit0", "⌘0"],
    ];
    for (const [zoomKey, name] of zoomKeys) {
      await app.press(zoomKey, { modifiers: ["Meta"] });
      await app.typeText("x");
      await app.waitFor(
        (selector) =>
          (
            document.querySelector(`${selector} [data-editor]`) as HTMLTextAreaElement | null
          )?.value.endsWith("x") === true,
        { timeout: 3_000 },
        card,
      );
      assert.deepEqual(
        await app.evaluate(readView),
        steady,
        `${name} in the editor leaves the view at 125%`,
      );
      await app.press("Backspace");
    }
    const keyed = await editorText(app, card);
    assert.ok(
      keyed?.endsWith(" ") === true,
      `Space went into the editor, not the canvas: ${keyed}`,
    );
    await app.evaluate(keepNativeMenusAway);
    const text = await centreOf(app, `${card} [data-editor]`);
    await app.pointer(text, "down", { button: "right" });
    await app.pointer(text, "up", { button: "right" });
    await app.evaluate(caretToEnd, card);
    await app.typeText("=");
    assert.equal(
      await editorText(app, card),
      `${keyed}=`,
      "a right press in the text leaves the editor open and the next key goes into it",
    );
    assert.deepEqual(
      await app.evaluate(readView),
      steady,
      "typing in the editor never pans or zooms",
    );
    assert.doesNotMatch(await app.evaluate(interactionKind), /space-pan/);
    await app.press("Escape");
    await app.snapshot(join(artifacts, "pan-zoom-after.png"));
    await app.quit();
  },
};
