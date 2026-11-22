import { cp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ChannelDriver } from "../channel.ts";
import type { Point, RunningApp } from "../driver.ts";
import { BOARD } from "../garden.ts";
import { claimRunFolder, removeAbandonedRuns, sweepReport } from "../scratch.ts";
import { buildApp, cargoBuild, command, NOTES, plantBoard, root } from "./common.ts";

const PAN_MS = 3_000;
const CLOCK_MS = 1_000;
const BUSY_MS = 30;
const LIMIT_MS = 16.7;
const PERCENTILE = 0.95;
const STEP_PX = 6;
const POINTER_EVERY_MS = 8;
const SWING_PX = 300;
const CARDS_WAIT_MS = 30_000;
const LEAST_FRAMES_PER_SECOND = 20;
const USAGE =
  "usage: node e2e/speed/pan.ts [--out <file>]\n" +
  `  builds the app at this checkout, plants one board of ${NOTES} notes, launches it in background mode,\n` +
  "  first proves that the hidden window keeps a frame clock and that a slow frame shows in it,\n" +
  `  then pans the canvas with the right button held, one pointer move every ${POINTER_EVERY_MS} ms, for ${PAN_MS / 1000} seconds and records the time between frames;\n` +
  `  fails when the ${PERCENTILE * 100}th percentile is over ${LIMIT_MS} ms by more than one step of the page clock, and exits 3 when frame times cannot be measured`;

type Frames = {
  readonly intervals: readonly number[];
  readonly moves: number;
};

function options(): { readonly out: string | null } {
  try {
    const { values } = parseArgs({ options: { out: { type: "string" } }, strict: true });
    return { out: values.out === undefined ? null : resolve(values.out) };
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exit(2);
  }
}

function startRecording(busyMs: number): null {
  const page = window as unknown as {
    __frames?: { intervals: number[]; moves: number; running: boolean; observer: MutationObserver };
  };
  const world = document.querySelector(".world");
  const record = {
    intervals: [] as number[],
    moves: 0,
    running: true,
    observer: new MutationObserver(() => {
      record.moves += 1;
    }),
  };
  if (world !== null) {
    record.observer.observe(world, { attributes: true, attributeFilter: ["style"] });
  }
  page.__frames = record;
  let last: number | null = null;
  const frame = (now: number) => {
    if (!record.running) {
      return;
    }
    if (last !== null) {
      record.intervals.push(now - last);
    }
    last = now;
    const until = performance.now() + busyMs;
    let clock = performance.now();
    while (clock < until) {
      clock = performance.now();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return null;
}

function stopRecording(): { intervals: number[]; moves: number } {
  const page = window as unknown as {
    __frames?: { intervals: number[]; moves: number; running: boolean; observer: MutationObserver };
  };
  const record = page.__frames;
  if (record === undefined) {
    return { intervals: [], moves: 0 };
  }
  record.running = false;
  record.observer.disconnect();
  return { intervals: record.intervals, moves: record.moves };
}

function clockResolution(): number {
  let least = Number.POSITIVE_INFINITY;
  let last = performance.now();
  for (let sample = 0; sample < 200_000 && least > 0.001; sample += 1) {
    const now = performance.now();
    if (now > last) {
      least = Math.min(least, now - last);
      last = now;
    }
  }
  return Math.round(least * 1000) / 1000;
}

function percentile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? Number.NaN;
}

function summary(frames: Frames) {
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    frames: frames.intervals.length,
    moves: frames.moves,
    median: round(percentile(frames.intervals, 0.5)),
    p95: round(percentile(frames.intervals, PERCENTILE)),
    max: round(Math.max(...frames.intervals)),
  };
}

async function record(
  app: RunningApp,
  ms: number,
  busyMs: number,
  during?: () => Promise<void>,
): Promise<Frames> {
  await app.evaluate(startRecording, busyMs);
  const started = Date.now();
  if (during === undefined) {
    await new Promise((done) => setTimeout(done, ms));
  } else {
    while (Date.now() - started < ms) {
      await during();
    }
  }
  return app.evaluate(stopRecording);
}

async function pan(app: RunningApp): Promise<Frames> {
  const from: Point = await app.evaluate(() => {
    const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
    return canvas === undefined
      ? { x: 400, y: 400 }
      : { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 };
  });
  let offset = 0;
  let direction = 1;
  await app.pointer(from, "down", { button: "right" });
  const frames = await record(app, PAN_MS, 0, async () => {
    offset += direction * STEP_PX;
    if (Math.abs(offset) >= SWING_PX) {
      direction = -direction;
    }
    const sent = Date.now();
    await app.pointer({ x: from.x + offset, y: from.y + offset / 2 }, "drag", { button: "right" });
    await new Promise((done) =>
      setTimeout(done, Math.max(0, POINTER_EVERY_MS - (Date.now() - sent))),
    );
  });
  await app.pointer({ x: from.x + offset, y: from.y + offset / 2 }, "up", { button: "right" });
  return frames;
}

async function launch(
  scratch: string,
  shell: string,
  board: string,
): Promise<{ driver: ChannelDriver; app: RunningApp }> {
  const driver = new ChannelDriver(shell, true, scratch);
  const app = await driver.launch({
    prepare: (workspace) => cp(board, join(workspace, BOARD), { recursive: true }),
  });
  await app.waitFor(
    (count) =>
      document.querySelectorAll("[data-card]").length === count &&
      document.querySelector(".world")?.getAttribute("data-layout") === "settled",
    { timeout: CARDS_WAIT_MS },
    NOTES,
  );
  return { driver, app };
}

function line(name: string, frames: Frames): string {
  const shown = summary(frames);
  return `${name}: ${shown.frames} frames, ${shown.moves} views drawn, median ${shown.median} ms, p95 ${shown.p95} ms, most ${shown.max} ms`;
}

const chosen = options();
for (const report of sweepReport(await removeAbandonedRuns())) {
  console.log(report);
}
const scratch = await claimRunFolder();
let exitCode = 0;
try {
  const commit = (await command(root, ["git", "rev-parse", "HEAD"])).trim();
  const head = await buildApp("head", root, commit, join(root, "target"));
  process.env.WB_E2E_WB = await cargoBuild(root, join(root, "target"), "wb", null);
  const board = join(scratch, "board");
  await plantBoard(board);
  const { driver, app } = await launch(scratch, head.shell, join(board, BOARD));
  try {
    const idle = await record(app, CLOCK_MS, 0);
    const busy = await record(app, CLOCK_MS, BUSY_MS);
    console.log(`clock  ${line("idle", idle)}`);
    console.log(`clock  ${line(`${BUSY_MS} ms of work in every frame`, busy)}`);
    const ticks = idle.intervals.length >= (LEAST_FRAMES_PER_SECOND * CLOCK_MS) / 1000;
    const seesSlowFrames = percentile(busy.intervals, 0.5) >= BUSY_MS;
    const panned = await pan(app);
    console.log(`pan    ${line(`${PAN_MS / 1000} s over ${NOTES} cards`, panned)}`);
    const resolution = await app.evaluate(clockResolution);
    console.log(`clock  the page clock counts in steps of ${resolution} ms`);
    const measurable = ticks && seesSlowFrames && panned.moves > 0;
    const p95 = percentile(panned.intervals, PERCENTILE);
    const late = p95 - resolution > LIMIT_MS;
    const verdict = !measurable ? "UNMEASURED" : late ? "FAIL" : "pass";
    console.log(
      measurable
        ? `${verdict}   pan: p95 ${summary(panned).p95} ms between frames, limit ${LIMIT_MS} ms plus one ${resolution} ms step of the clock`
        : `${verdict}   pan: the hidden window ${ticks ? "keeps a frame clock" : "keeps no frame clock"}, ${seesSlowFrames ? "and a slow frame shows" : "and a slow frame does not show"}, ${panned.moves} views drawn; frame times cannot be measured here`,
    );
    if (chosen.out !== null) {
      await writeFile(
        chosen.out,
        `${JSON.stringify({ probe: "pan", notes: NOTES, background: true, commit: head.commit, idle: summary(idle), busy: summary(busy), pan: summary(panned), intervals: panned.intervals, resolution, limit: LIMIT_MS, verdict }, null, 2)}\n`,
      );
    }
    exitCode = verdict === "pass" ? 0 : verdict === "FAIL" ? 1 : 3;
  } finally {
    await app.quit().catch(() => undefined);
    await driver.dispose();
  }
} catch (error) {
  exitCode = 2;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
process.exitCode = exitCode;
