import { cp, rm, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ChannelDriver } from "../channel.ts";
import type { Point, PointerOptions, RunningApp } from "../driver.ts";
import { BOARD } from "../garden.ts";
import { claimRunFolder, removeAbandonedRuns, sweepReport } from "../scratch.ts";
import { buildApp, cargoBuild, command, NOTES, plantBoard, root } from "./common.ts";

const LIMIT_MS = 4;
const PERCENTILE = 0.95;
const ROUNDS = 5;
const STEPS = 300;
const STEP_PX = 6;
const SWING_STEPS = 50;
const POINTER_EVERY_MS = 8;
const LEAST_SHARE_OF_STEPS = 0.9;
const CARDS_WAIT_MS = 30_000;
const VIEW_WAIT_MS = 10_000;
const LEAST_CARD_PX = 8;
const CLICK_WAIT_MS = 3_000;
const ZOOM_OUT_STEP = 0.8;
const LEAST_ZOOM = 0.04;
const USAGE =
  "usage: node e2e/speed/pan.ts [--selected <count> | --dragged <count>] [--out <file>]\n" +
  `  builds the app at this checkout, plants one board of ${NOTES} notes and launches it in background mode;\n` +
  `  moves the pointer along one path ${ROUNDS} times at rest and ${ROUNDS} times panning with the right button held, in turn,\n` +
  `  ${STEPS} moves each, one every ${POINTER_EVERY_MS} ms, and times the page's work for every move: its script, then the style and layout it leaves;\n` +
  `  fails when the ${PERCENTILE * 100}th percentile of the work per pan move is over ${LIMIT_MS} ms,\n` +
  `  and exits 3 when the moves at rest did not arrive, the pan drew nothing, or the work per move at rest is already over ${LIMIT_MS} ms;
` +
  "  a page too slow for every move gets fewer, coalesced ones, so the count of pan moves decides nothing, nor do the frame times printed;\n" +
  "  --selected zooms out by ⌘- until that many cards are at least 8 px, ⇧-clicks them, then returns to 100% with ⌘0 before the moves;\n" +
  "  --dragged selects that many cards the same way, fits them with ⇧2, and instead of panning drags them with the primary button\n" +
  "  from the middle of one of them, ending each drag with Escape so that nothing is written";

type Segment = {
  readonly work: readonly number[];
  readonly frames: readonly number[];
  readonly drawn: number;
};

type Side = "rest" | "pan" | "drag";

type Options = {
  readonly out: string | null;
  readonly selected: number | null;
  readonly dragged: number | null;
};

function count(value: string | undefined, name: string): number | null {
  const parsed = value === undefined ? null : Number(value);
  if (parsed !== null && !(Number.isInteger(parsed) && parsed >= 0)) {
    throw new Error(`--${name} takes a whole number, not ${value}`);
  }
  return parsed;
}

function options(): Options {
  try {
    const { values } = parseArgs({
      options: {
        out: { type: "string" },
        selected: { type: "string" },
        dragged: { type: "string" },
      },
      strict: true,
    });
    const selected = count(values.selected, "selected");
    const dragged = count(values.dragged, "dragged");
    if (selected !== null && dragged !== null) {
      throw new Error("--selected and --dragged cannot be given together");
    }
    return { out: values.out === undefined ? null : resolve(values.out), selected, dragged };
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exit(2);
  }
}

const load = () =>
  loadavg()
    .map((average) => average.toFixed(2))
    .join(" ");

type PageRecord = {
  work: number[];
  frames: number[];
  drawn: number;
  started: number;
  lastFrame: number | null;
};

function installRecorder(): null {
  const page = window as unknown as { __pan?: PageRecord };
  const world = document.querySelector(".world");
  if (world === null) {
    throw new Error("the page has no .world");
  }
  const record: PageRecord = { work: [], frames: [], drawn: 0, started: 0, lastFrame: null };
  page.__pan = record;
  new MutationObserver(() => {
    record.drawn += 1;
  }).observe(world, { attributes: true, attributeFilter: ["style"] });
  window.addEventListener(
    "pointermove",
    () => {
      record.started = performance.now();
    },
    { capture: true },
  );
  window.addEventListener("pointermove", () => {
    void getComputedStyle(world).transform;
    void document.body.offsetHeight;
    record.work.push(performance.now() - record.started);
  });
  const frame = (now: number) => {
    if (record.lastFrame !== null) {
      record.frames.push(now - record.lastFrame);
    }
    record.lastFrame = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return null;
}

function takeRecord(): Segment {
  const record = (window as unknown as { __pan: PageRecord }).__pan;
  const taken = { work: record.work, frames: record.frames, drawn: record.drawn };
  record.work = [];
  record.frames = [];
  record.drawn = 0;
  record.lastFrame = null;
  return taken;
}

function percentile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? Number.NaN;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function summary(segments: readonly Segment[]) {
  const work = segments.flatMap((segment) => segment.work);
  const frames = segments.flatMap((segment) => segment.frames);
  return {
    moves: work.length,
    drawn: segments.reduce((sum, segment) => sum + segment.drawn, 0),
    workMean: round2(work.reduce((sum, ms) => sum + ms, 0) / work.length),
    workMedian: round2(percentile(work, 0.5)),
    workP95: round2(percentile(work, PERCENTILE)),
    workMost: round2(Math.max(...work)),
    frameMedian: round2(percentile(frames, 0.5)),
    frameP95: round2(percentile(frames, PERCENTILE)),
  };
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function along(from: Point, step: number): Point {
  const swing = step % (2 * SWING_STEPS);
  const offset = (swing < SWING_STEPS ? swing : 2 * SWING_STEPS - swing) * STEP_PX;
  return { x: from.x + offset, y: from.y + offset / 2 };
}

const draggedNow = (): number => document.querySelectorAll(".card.dragging").length;

async function segment(
  app: RunningApp,
  from: Point,
  side: Side,
  dragged: number | null,
): Promise<Segment> {
  const held: PointerOptions = side === "pan" ? { button: "right" } : {};
  if (side !== "rest") {
    await app.pointer(from, "down", held);
  }
  await app.evaluate(takeRecord);
  for (let step = 1; step <= STEPS; step += 1) {
    const sent = Date.now();
    await app.pointer(along(from, step), "drag", held);
    await pause(Math.max(0, POINTER_EVERY_MS - (Date.now() - sent)));
  }
  const taken = await app.evaluate(takeRecord);
  if (side === "drag") {
    const moving = await app.evaluate(draggedNow);
    if (moving !== dragged) {
      throw new Error(`${moving} cards were dragged, not ${dragged}`);
    }
    await app.press("Escape");
    await app.waitFor(() => document.querySelector(".card.dragging") === null, {
      timeout: CLICK_WAIT_MS,
    });
  }
  if (side !== "rest") {
    await app.pointer(along(from, STEPS), "up", held);
  }
  return { ...taken, drawn: side === "drag" ? taken.work.length : taken.drawn };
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

function viewAtRest(zoom: number): boolean {
  const canvas = document.querySelector(".canvas");
  const world = document.querySelector(".world");
  const scaled = document.querySelector(".world-scale");
  if (
    canvas === null ||
    world === null ||
    scaled === null ||
    canvas.classList.contains("gliding")
  ) {
    return false;
  }
  const own = new DOMMatrix(getComputedStyle(world).transform).a;
  const painted = new DOMMatrix(getComputedStyle(scaled).transform).a;
  return own === 1 && Math.abs(painted - zoom) < 0.0005;
}

type Target = { readonly id: string; readonly at: Point };

function cardsToClick(count: number, least: number): Target[] {
  const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
  if (canvas === undefined) {
    return [];
  }
  const targets: Target[] = [];
  for (const card of document.querySelectorAll("[data-card]")) {
    if (targets.length === count) {
      break;
    }
    const rect = card.getBoundingClientRect();
    const at = {
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + Math.min(rect.height / 2, least)),
    };
    const large = rect.width >= least && rect.height >= least;
    const inside =
      at.x > canvas.left && at.x < canvas.right && at.y > canvas.top && at.y < canvas.bottom;
    if (large && inside && document.elementFromPoint(at.x, at.y)?.closest("[data-card]") === card) {
      targets.push({ id: String(card.getAttribute("data-card")), at });
    }
  }
  return targets;
}

const selectedIds = (): string[] =>
  Array.from(document.querySelectorAll(".card.selected"), (card) =>
    String(card.getAttribute("data-card")),
  );

function grabPoint(): Point | null {
  const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
  for (const card of document.querySelectorAll(".card.selected")) {
    const rect = card.getBoundingClientRect();
    const at = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + 12) };
    if (
      canvas !== undefined &&
      at.x > canvas.left &&
      at.x < canvas.right &&
      at.y > canvas.top &&
      at.y < canvas.bottom &&
      document.elementFromPoint(at.x, at.y)?.closest("[data-card]") === card
    ) {
      return at;
    }
  }
  return null;
}

async function selectCards(app: RunningApp, count: number): Promise<number> {
  let zoom = 1;
  let targets = await app.evaluate(cardsToClick, count, LEAST_CARD_PX);
  while (targets.length < count && zoom * ZOOM_OUT_STEP >= LEAST_ZOOM) {
    await app.press("Minus", { modifiers: ["Meta"] });
    zoom *= ZOOM_OUT_STEP;
    await app.waitFor(viewAtRest, { timeout: VIEW_WAIT_MS }, zoom);
    targets = await app.evaluate(cardsToClick, count, LEAST_CARD_PX);
  }
  if (targets.length < count) {
    throw new Error(`only ${targets.length} cards are large enough to click, not ${count}`);
  }
  for (const target of targets) {
    await app.pointer(target.at, "down", { modifiers: ["Shift"] });
    await app.pointer(target.at, "up", { modifiers: ["Shift"] });
    await app.waitFor(
      (id) => document.querySelector(`[data-card="${id}"]`)?.classList.contains("selected"),
      { timeout: CLICK_WAIT_MS },
      target.id,
    );
  }
  await app.press("Digit0", { modifiers: ["Meta"] });
  await app.waitFor(viewAtRest, { timeout: VIEW_WAIT_MS }, 1);
  const selected = await app.evaluate(selectedIds);
  const wanted = new Set(targets.map((target) => target.id));
  const missing = [...wanted].filter((id) => !selected.includes(id));
  const extra = selected.filter((id) => !wanted.has(id));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `${selected.length} cards are selected, not the ${count} clicked at zoom ${zoom.toFixed(3)}: missing ${missing.join(", ") || "none"}; extra ${extra.join(", ") || "none"}`,
    );
  }
  return selected.length;
}

function line(side: Side, shown: ReturnType<typeof summary>): string {
  return `${side.padEnd(4)}   ${shown.moves} moves, ${shown.drawn} views drawn; work per move mean ${shown.workMean} ms, median ${shown.workMedian} ms, p95 ${shown.workP95} ms, most ${shown.workMost} ms; frames median ${shown.frameMedian} ms, p95 ${shown.frameP95} ms`;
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
    const wanted = chosen.selected ?? chosen.dragged;
    const selected = wanted === null ? null : await selectCards(app, wanted);
    if (selected !== null) {
      console.log(`select ${selected} cards selected`);
    }
    const moving: Side = chosen.dragged === null ? "pan" : "drag";
    let grab: Point | null = null;
    if (moving === "drag") {
      await app.press("Digit2", { modifiers: ["Shift"] });
      await app.waitFor(() => !document.querySelector(".canvas")?.classList.contains("gliding"), {
        timeout: VIEW_WAIT_MS,
      });
      grab = await app.evaluate(grabPoint);
      if (grab === null) {
        throw new Error("no selected card can be grabbed after fitting the selection");
      }
      const zoom = await app.evaluate(
        () =>
          new DOMMatrix(
            getComputedStyle(document.querySelector(".world-scale") as Element).transform,
          ).a,
      );
      console.log(
        `drag   ${selected} cards from (${grab.x}, ${grab.y}) at zoom ${zoom.toFixed(3)}`,
      );
    }
    const storedBefore = await app.operations();
    await app.evaluate(installRecorder);
    const from: Point =
      grab ??
      (await app.evaluate(() => {
        const canvas = document.querySelector(".canvas")?.getBoundingClientRect();
        return canvas === undefined
          ? { x: 400, y: 300 }
          : { x: canvas.left + canvas.width / 4, y: canvas.top + canvas.height / 3 };
      }));
    const loadBefore = load();
    console.log(`load   ${loadBefore} before the moves`);
    const segments: Record<Side, Segment[]> = { rest: [], pan: [], drag: [] };
    for (let round = 0; round < ROUNDS; round += 1) {
      for (const side of ["rest", moving] as const) {
        segments[side].push(await segment(app, from, side, chosen.dragged));
      }
    }
    const loadAfter = load();
    const rest = summary(segments.rest);
    const pan = summary(segments[moving]);
    console.log(line("rest", rest));
    console.log(line(moving, pan));
    const written = (await app.operations()).filter(
      (operation) =>
        operation.kind !== "saveView" &&
        !storedBefore.some(
          (before) =>
            before.kind === operation.kind &&
            before.note === operation.note &&
            before.outcome === operation.outcome &&
            before.count === operation.count,
        ),
    );
    if (written.length > 0) {
      throw new Error(`the moves wrote to the board: ${JSON.stringify(written)}`);
    }
    const sent = ROUNDS * STEPS;
    const arrived = rest.moves >= sent * LEAST_SHARE_OF_STEPS && pan.drawn > 0;
    const quiet = rest.workP95 <= LIMIT_MS;
    const verdict = !arrived || !quiet ? "UNMEASURED" : pan.workP95 > LIMIT_MS ? "FAIL" : "pass";
    console.log(
      verdict === "UNMEASURED"
        ? `${verdict}   ${moving}: ${arrived ? "the moves arrived" : `${rest.moves} of ${sent} moves at rest arrived, ${pan.drawn} moves drawn`}; ${quiet ? "the page is quiet at rest" : `the work per move at rest is already ${rest.workP95} ms at p95`}; load ${loadAfter}`
        : `${verdict}   ${moving}: work per ${moving} move p95 ${pan.workP95} ms, at rest ${rest.workP95} ms, limit ${LIMIT_MS} ms; load ${loadAfter}`,
    );
    if (chosen.out !== null) {
      await writeFile(
        chosen.out,
        `${JSON.stringify({ probe: moving, notes: NOTES, selected, background: true, commit: head.commit, rest, pan, limit: LIMIT_MS, load: { before: loadBefore, after: loadAfter }, verdict }, null, 2)}\n`,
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
