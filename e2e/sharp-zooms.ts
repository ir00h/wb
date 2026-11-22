import { mkdir, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { launchGarden } from "./board-page.ts";
import { ChannelDriver } from "./channel.ts";
import type { Point, RunningApp } from "./driver.ts";
import { claimRunFolder, removeAbandonedRuns, sweepReport } from "./scratch.ts";
import {
  describe,
  isSharp,
  type Reading,
  readSharpness,
  SAME_WITHIN,
  SHARP_WITHIN,
  viewAtRest,
  watchView,
} from "./sharpness.ts";

const PINCH_EVENTS = 12;
const PINCH_STEP = -4;
const USAGE =
  "usage: node e2e/sharp-zooms.ts --out <folder> [--trials <n>] [--kinds <a,b,..>]\n" +
  "  launches target/debug/whiteboard-automation (or WB_E2E_SHELL) on the garden board in background mode;\n" +
  "  for each kind of zoom, n times from a different pan: does the zoom, waits until the view rests,\n" +
  "  captures the window as the window server shows it and the page's own render of the same view,\n" +
  `  and counts the text as blurred when its gradient energy is more than ${SHARP_WITHIN * 100}% away from the page's\n` +
  `  or its brightness differs from the page's by more than ${SAME_WITHIN} of 255 per pixel on average;\n` +
  "  exits 1 when any zoom left the text blurred";

type Kind = {
  readonly name: string;
  run(app: RunningApp, at: Point): Promise<void>;
};

const meta = { modifiers: ["Meta"] } as const;

async function pinch(app: RunningApp, at: Point, step: number): Promise<void> {
  for (let event = 0; event < PINCH_EVENTS; event += 1) {
    await app.wheel(at, { dy: step, modifiers: ["Control"] });
  }
}

async function untilRest(app: RunningApp): Promise<void> {
  await watchView(app);
  await viewAtRest(app, false);
}

const KINDS: readonly Kind[] = [
  { name: "pinch-in", run: (app, at) => pinch(app, at, PINCH_STEP) },
  { name: "pinch-out", run: (app, at) => pinch(app, at, -PINCH_STEP) },
  { name: "ctrl-scroll", run: (app, at) => app.wheel(at, { dy: -30, modifiers: ["Control"] }) },
  { name: "cmd-equal", run: (app) => app.press("Equal", meta) },
  { name: "cmd-minus", run: (app) => app.press("Minus", meta) },
  {
    name: "cmd-zero",
    run: async (app) => {
      await app.press("Equal", meta);
      await untilRest(app);
      await watchView(app);
      await app.press("Digit0", meta);
    },
  },
  { name: "fit-all", run: (app) => app.press("Digit1", { modifiers: ["Shift"] }) },
  {
    name: "in-to-250",
    run: async (app) => {
      for (let press = 0; press < 5; press += 1) {
        await app.press("Equal", meta);
      }
    },
  },
  {
    name: "out-and-in",
    run: async (app) => {
      await app.press("Minus", meta);
      await untilRest(app);
      await watchView(app);
      await app.press("Equal", meta);
    },
  },
  {
    name: "pan-after-zoom",
    run: async (app, at) => {
      await app.press("Equal", meta);
      await app.wheel(at, { dx: 30, dy: 20 });
    },
  },
  {
    name: "zoom-while-resting",
    run: async (app) => {
      await app.press("Equal", meta);
      await app.evaluate(() => new Promise((done) => setTimeout(() => done(null), 80)));
      await app.press("Equal", meta);
    },
  },
];

function options(): { out: string; trials: number; kinds: readonly Kind[] } {
  try {
    const { values } = parseArgs({
      options: {
        out: { type: "string" },
        trials: { type: "string", default: "10" },
        kinds: { type: "string" },
      },
      strict: true,
    });
    if (values.out === undefined) {
      throw new Error("--out is required");
    }
    const wanted = values.kinds?.split(",");
    const kinds = wanted === undefined ? KINDS : KINDS.filter((kind) => wanted.includes(kind.name));
    if (kinds.length === 0) {
      throw new Error(
        `no kind matches; the kinds are ${KINDS.map((kind) => kind.name).join(", ")}`,
      );
    }
    return { out: resolve(values.out), trials: Number.parseInt(values.trials, 10), kinds };
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exit(2);
  }
}

const load = () =>
  loadavg()
    .map((average) => average.toFixed(2))
    .join(" ");

function canvasMiddle(): Point {
  const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
  if (canvas === undefined) {
    throw new Error("the page has no .canvas");
  }
  return { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 3 };
}

async function startFrom(app: RunningApp, trial: number, middle: Point): Promise<void> {
  await watchView(app);
  await app.press("Digit1", { modifiers: ["Shift"] });
  await untilRest(app);
  await watchView(app);
  await app.press("Digit0", meta);
  await untilRest(app);
  await watchView(app);
  await app.wheel(middle, { dx: ((trial * 37) % 160) - 80, dy: ((trial * 53) % 120) - 60 });
  await untilRest(app);
}

const chosen = options();
for (const report of sweepReport(await removeAbandonedRuns())) {
  console.error(report);
}
const shell = resolve(process.env.WB_E2E_SHELL ?? "target/debug/whiteboard-automation");
process.env.WB_E2E_WB = resolve(process.env.WB_E2E_WB ?? "target/debug/wb");
const scratch = await claimRunFolder();
const driver = new ChannelDriver(shell, true, scratch);
await mkdir(chosen.out, { recursive: true });
const rows: {
  kind: string;
  trial: number;
  before: Reading;
  first: Reading;
  later: Reading | null;
}[] = [];
let exitCode = 0;
try {
  console.log(`load   ${load()} before`);
  const { app } = await launchGarden(driver);
  const middle = await app.evaluate(canvasMiddle);
  console.log(`scale  ${(await app.window()).scale} device pixels per point`);
  for (const kind of chosen.kinds) {
    let blurred = 0;
    let stayed = 0;
    for (let trial = 0; trial < chosen.trials; trial += 1) {
      await startFrom(app, trial, middle);
      const name = `${kind.name}-${trial}`;
      const before = await readSharpness(app, chosen.out, `${name}-before`);
      await watchView(app);
      await kind.run(app, middle);
      await viewAtRest(app, true);
      const first = await readSharpness(app, chosen.out, name);
      let later: Reading | null = null;
      if (!isSharp(first)) {
        blurred += 1;
        await app.evaluate(() => new Promise((done) => setTimeout(() => done(null), 1_000)));
        later = await readSharpness(app, chosen.out, `${name}-later`);
        if (!isSharp(later)) {
          stayed += 1;
        }
      }
      rows.push({ kind: kind.name, trial, before, first, later });
      console.log(
        `${name.padEnd(24)} ${isSharp(first) ? "sharp  " : "BLURRED"} ${describe(first)}${later === null ? "" : `; 1 s later ${later.ratio.toFixed(4)}`}; before the zoom ${before.ratio.toFixed(4)}`,
      );
    }
    console.log(
      `kind ${kind.name}: ${blurred} of ${chosen.trials} blurred at rest, ${stayed} still blurred 1 s later`,
    );
    if (blurred > 0) {
      exitCode = 1;
    }
  }
  console.log(`load   ${load()} after`);
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  exitCode = 3;
} finally {
  await writeFile(join(chosen.out, "readings.json"), JSON.stringify(rows, null, 2));
  await driver.dispose().catch((error: unknown) => {
    console.error(String(error));
    exitCode = 3;
  });
}
process.exit(exitCode);
