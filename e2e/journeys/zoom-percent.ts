import assert from "node:assert/strict";
import { launchGarden } from "../board-page.ts";
import type { Journey, RunningApp } from "../driver.ts";

const WAIT = { timeout: 5_000 };
const ZOOM_OUT_STEPS = 15;

type Frame = { readonly picture: number; readonly shown: string };

async function startSampling(app: RunningApp): Promise<void> {
  await app.evaluate(() => {
    const page = window as unknown as {
      sampled: { frames: Frame[]; changes: number; on: boolean };
    };
    const level = document.querySelector("[data-zoom-level]");
    const world = document.querySelector(".world");
    const scaled = document.querySelector(".world-scale");
    if (level === null || world === null || scaled === null) {
      throw new Error("the page has no zoom level or no world");
    }
    page.sampled = { frames: [], changes: 0, on: true };
    new MutationObserver((records) => {
      page.sampled.changes += records.length;
    }).observe(level, { characterData: true, childList: true, subtree: true });
    const frame = () => {
      if (!page.sampled.on) {
        return;
      }
      const outer = new DOMMatrix(getComputedStyle(world).transform);
      const inner = new DOMMatrix(getComputedStyle(scaled).transform);
      page.sampled.frames.push({ picture: outer.a * inner.a, shown: level.textContent ?? "" });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return null;
  });
}

function stopSampling(
  app: RunningApp,
): Promise<{ readonly frames: readonly Frame[]; readonly changes: number }> {
  return app.evaluate(() => {
    const page = window as unknown as {
      sampled: { frames: Frame[]; changes: number; on: boolean };
    };
    page.sampled.on = false;
    return { frames: page.sampled.frames, changes: page.sampled.changes };
  });
}

async function glideEnded(app: RunningApp): Promise<void> {
  await app.waitFor(() => !document.querySelector(".canvas")?.classList.contains("gliding"), WAIT);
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
      () => document.querySelector(".canvas")?.classList.contains("gliding") === true,
      WAIT,
    );
    await glideEnded(app);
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
    const pan = await stopSampling(app);
    assert.equal(pan.changes, 0, "a pan changed the percent's text");
    await app.quit();
  },
};
