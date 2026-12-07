import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { layoutSettled, SHOWN_WAIT } from "../board-page.ts";
import { TEST_RUN_TITLE } from "../channel.ts";
import type { Journey, RunningApp } from "../driver.ts";
import { readPng } from "../png.ts";

const PRODUCT_NAME = "Whiteboard";
const FIRST_BOARD = "My first board";
const FRAME_WAIT_MS = 5_000;
const TITLE_BAR_HEIGHT = 48;
const TRAFFIC_LIGHTS_END = 94;

function inTopBar(app: RunningApp): Promise<readonly { name: string; left: number }[]> {
  return app.evaluate((height) => {
    const bar = Array.from(
      document.querySelectorAll(".outline-header > *, .toolbar > *, .toolbar .group > *"),
    );
    return bar
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.top < height)
      .map(({ element, box }) => ({
        name: element.getAttribute("aria-label") ?? element.textContent ?? element.tagName,
        left: box.left,
      }));
  }, TITLE_BAR_HEIGHT);
}

async function watchRefusals(app: RunningApp): Promise<void> {
  await app.evaluate(() => {
    const page = window as unknown as { refusals: string[] };
    page.refusals = [];
    window.addEventListener("unhandledrejection", (event) =>
      page.refusals.push(String(event.reason)),
    );
    const report = console.error.bind(console);
    console.error = (...parts: unknown[]) => {
      page.refusals.push(parts.map(String).join(" "));
      report(...parts);
    };
    return null;
  });
}

async function refusalsAfterTheShellAnswers(app: RunningApp): Promise<readonly string[]> {
  return app.evaluate(async () => {
    const page = window as unknown as {
      refusals: string[];
      __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
    };
    await page.__TAURI_INTERNALS__.invoke("plugin:window|title", { label: "main" });
    return page.refusals;
  });
}

export const windowOpens: Journey = {
  name: "the window opens on a first board, renders, and is dragged by its top bar",
  async run(driver, artifacts) {
    const app = await driver.launch();

    const probe = await app.evaluate(
      (label, times) => `${label} ${times * document.title.length} ${document.title}`,
      "probe",
      3,
    );
    assert.equal(
      probe,
      `probe ${3 * PRODUCT_NAME.length} ${PRODUCT_NAME}`,
      "the channel did not run the function with its arguments in the page",
    );

    const facts = await app.window();
    assert.equal(facts.title, facts.background ? TEST_RUN_TITLE : PRODUCT_NAME);
    assert.equal(facts.visible, true, "the window is not visible on screen");

    const rendering = await app.evaluate(
      (wait) =>
        new Promise<{ visibility: DocumentVisibilityState; framed: boolean }>((resolve) => {
          const settle = (framed: boolean) =>
            resolve({ visibility: document.visibilityState, framed });
          requestAnimationFrame(() => settle(true));
          setTimeout(() => settle(false), wait);
        }),
      FRAME_WAIT_MS,
    );
    assert.deepEqual(
      rendering,
      { visibility: "visible", framed: true },
      "the page is not rendering: it is hidden or draws no animation frame",
    );

    await app
      .waitFor(
        (name) => document.querySelector(".crumbs .crumb-current")?.textContent === name,
        SHOWN_WAIT,
        FIRST_BOARD,
      )
      .catch((cause: unknown) => {
        throw new Error(`an empty workspace did not open on a board named "${FIRST_BOARD}"`, {
          cause,
        });
      });
    await layoutSettled(app);
    const folders = await readdir(app.workspace);
    assert.ok(
      folders.length === 1,
      `the first board is not one folder in the workspace: ${folders.join(", ")}`,
    );

    const outlineShown = await app.evaluate(() => document.querySelector(".outline") !== null);
    for (const outline of [outlineShown, !outlineShown]) {
      if (outline !== (await app.evaluate(() => document.querySelector(".outline") !== null))) {
        await app.press("Backslash", { modifiers: ["Meta"] });
        await app.waitFor(
          (wanted) => (document.querySelector(".outline") !== null) === wanted,
          SHOWN_WAIT,
          outline,
        );
      }
      const items = await inTopBar(app);
      assert.ok(items.length > 0, "nothing is drawn in the top bar");
      const under = items.filter((item) => item.left < TRAFFIC_LIGHTS_END - 0.5);
      assert.deepEqual(
        under,
        [],
        `with the outline ${outline ? "shown" : "hidden"}, these sit under the traffic lights`,
      );
    }

    await watchRefusals(app);
    const spacer = await app.evaluate(() => {
      const box = document.querySelector(".toolbar .spacer")?.getBoundingClientRect();
      return box === undefined ? null : { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    assert.ok(spacer !== null, "the toolbar has no empty stretch to hold the window by");
    assert.equal(
      await app.evaluate(
        (at) =>
          document.elementFromPoint(at.x, at.y)?.hasAttribute("data-tauri-drag-region") ?? false,
        spacer,
      ),
      true,
      "the empty stretch of the toolbar does not hold the window",
    );
    await app.pointer(spacer, "down");
    await app.pointer({ x: spacer.x + 30, y: spacer.y + 20 }, "drag");
    await app.pointer({ x: spacer.x + 30, y: spacer.y + 20 }, "up");
    assert.deepEqual(
      await refusalsAfterTheShellAnswers(app),
      [],
      "the shell refused what a press on the top bar asked for",
    );

    const shot = join(artifacts, "window-opens.png");
    await app.snapshot(shot);
    const png = await readPng(shot);
    assert.deepEqual(
      { width: png.width, height: png.height },
      {
        width: Math.round(facts.width * facts.scale),
        height: Math.round(facts.height * facts.scale),
      },
    );
    assert.ok(png.colours > 1, `the snapshot is blank: it holds ${png.colours} colour`);

    await app.quit();
    assert.equal(app.isRunning(), false);
  },
};
