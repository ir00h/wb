import assert from "node:assert/strict";
import { launchGarden } from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";

const WAIT = { timeout: 5_000 };
const ZOOM_OUT_STEPS = 15;

type Frame = { readonly picture: number; readonly shown: string };
type Sampled = { frames: Frame[]; changes: number; wheels: number; on: boolean };

async function startSampling(app: RunningApp): Promise<void> {
  await app.evaluate(() => {
    const page = window as unknown as { sampled: Sampled };
    const level = document.querySelector("[data-zoom-level]");
    const world = document.querySelector(".world");
    const scaled = document.querySelector(".world-scale");
    if (level === null || world === null || scaled === null) {
      throw new Error("the page has no zoom level or no world");
    }
    const sampled: Sampled = { frames: [], changes: 0, wheels: 0, on: true };
    page.sampled = sampled;
    window.addEventListener(
      "wheel",
      () => {
        sampled.wheels += 1;
      },
      { capture: true, passive: true },
    );
    new MutationObserver((records) => {
      sampled.changes += records.length;
    }).observe(level, { characterData: true, childList: true, subtree: true });
    const frame = () => {
      if (!sampled.on) {
        return;
      }
      const outer = new DOMMatrix(getComputedStyle(world).transform);
      const inner = new DOMMatrix(getComputedStyle(scaled).transform);
      sampled.frames.push({ picture: outer.a * inner.a, shown: level.textContent ?? "" });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return null;
  });
}

function stopSampling(
  app: RunningApp,
): Promise<{ readonly frames: readonly Frame[]; readonly changes: number }> {
  return app.evaluate(
    () =>
      new Promise<{ frames: Frame[]; changes: number }>((resolve) => {
        const page = window as unknown as { sampled: Sampled };
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            page.sampled.on = false;
            resolve({ frames: page.sampled.frames, changes: page.sampled.changes });
          }),
        );
      }),
  );
}

export const zoomPercent: Journey = {
  name: "the percent shows the zoom of every frame of a glide, and a pan leaves it alone",
  async run(driver) {
    const { app } = await launchGarden(driver);
    for (let step = 0; step < ZOOM_OUT_STEPS; step += 1) {
      await app.press("Minus", { modifiers: ["Meta"] });
    }
    await app.waitFor(
      () => document.querySelector("[data-zoom-level]")?.textContent === "4%",
      WAIT,
    );

    await startSampling(app);
    await app.press("Digit1", { modifiers: ["Shift"] });
    await app.waitFor(
      () =>
        document.querySelector("[data-zoom-level]")?.textContent !== "4%" &&
        !document.querySelector(".canvas")?.classList.contains("gliding"),
      WAIT,
    );
    const glide = await stopSampling(app);
    const moving = glide.frames.filter(
      (frame, index) => index > 0 && frame.picture !== glide.frames[index - 1]?.picture,
    );
    const differing = glide.frames.filter(
      (frame) => frame.shown !== `${Math.round(frame.picture * 100)}%`,
    );
    assert.ok(moving.length >= 3, `the glide drew only ${moving.length} frames that moved`);
    assert.deepEqual(differing, [], "the percent differs from the picture in a frame of a glide");

    const middle = { x: 700, y: 450 };
    await startSampling(app);
    for (let step = 0; step < 20; step += 1) {
      await app.wheel(middle, { dx: 6, dy: 4 });
    }
    await app.waitFor(
      (wanted) => (window as unknown as { sampled: Sampled }).sampled.wheels === wanted,
      WAIT,
      20,
    );
    const pan = await stopSampling(app);
    assert.equal(pan.changes, 0, "a pan changed the percent's text");
    await app.quit();
  },
};
