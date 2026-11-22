import { access, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ChannelDriver } from "../channel.ts";
import { BOARD } from "../garden.ts";
import { claimRunFolder, removeAbandonedRuns, sweepReport } from "../scratch.ts";
import {
  type Build,
  buildApp,
  cargoBuild,
  command,
  NOTES,
  plantBoard,
  root,
  speedFolder,
} from "./common.ts";

const LAUNCHES = 9;
const CARDS_WAIT_MS = 30_000;
const ALLOWED_RISE = 0.25;
const EXPORTED_MARK = ".exported";
const USAGE =
  "usage: node e2e/speed/open.ts [--base <commit>] [--out <file>]\n" +
  `  builds the app at <commit> (origin/main unless given) and at this checkout, plants one board of ${NOTES} notes,\n` +
  `  launches the two builds ${LAUNCHES} times each in background mode, in turn and the base first after one launch of each that is not counted, and times the launch to the first card painted;\n` +
  `  fails when the least launch of this checkout is more than ${ALLOWED_RISE * 100}% over the least launch of <commit>`;

const load = () =>
  loadavg()
    .map((average) => average.toFixed(2))
    .join(" ");

type Launch = {
  readonly ms: number;
  readonly untilPage: number;
  readonly cardAtFirstLook: boolean;
};

type Measured = Build & {
  readonly launches: readonly Launch[];
  readonly median: number;
  readonly min: number;
  readonly max: number;
};

function options(): { readonly base: string; readonly out: string | null } {
  try {
    const { values } = parseArgs({
      options: { base: { type: "string", default: "origin/main" }, out: { type: "string" } },
      strict: true,
    });
    return { base: values.base, out: values.out === undefined ? null : resolve(values.out) };
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exit(2);
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function commitOf(name: string): Promise<string> {
  return (await command(root, ["git", "rev-parse", "--verify", `${name}^{commit}`])).trim();
}

async function exportCommit(commit: string): Promise<string> {
  const folder = join(speedFolder, "source", commit);
  if (await exists(join(folder, EXPORTED_MARK))) {
    return folder;
  }
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await command(root, ["sh", "-c", 'git archive "$1" | tar -x -C "$2"', "sh", commit, folder]);
  await writeFile(join(folder, EXPORTED_MARK), `${commit}\n`);
  return folder;
}

function firstCardPainted(): Promise<{
  painted: number;
  navigated: number;
  cardAtFirstLook: boolean;
}> {
  const cardShown = () => document.querySelector("[data-card]") !== null;
  const cardAtFirstLook = cardShown();
  return new Promise((done) => {
    const look = () => {
      if (cardShown()) {
        requestAnimationFrame(() =>
          done({
            painted: performance.timeOrigin + performance.now(),
            navigated: performance.timeOrigin,
            cardAtFirstLook,
          }),
        );
      } else {
        requestAnimationFrame(look);
      }
    };
    look();
  });
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1
      ? sorted[middle]
      : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return value ?? Number.NaN;
}

async function launchOnce(build: Build, board: string, scratch: string): Promise<Launch> {
  const driver = new ChannelDriver(build.shell, true, scratch);
  try {
    let started = 0;
    const app = await driver.launch({
      prepare: async (workspace) => {
        await cp(board, join(workspace, BOARD), { recursive: true });
        started = Date.now();
      },
    });
    const seen = await app.evaluate(firstCardPainted);
    const cards = await app.waitFor(
      (count) => document.querySelectorAll("[data-card]").length === count,
      { timeout: CARDS_WAIT_MS },
      NOTES,
    );
    if (!cards) {
      throw new Error(`${build.name} did not show ${NOTES} cards`);
    }
    return {
      ms: Math.round(seen.painted - started),
      untilPage: Math.round(seen.navigated - started),
      cardAtFirstLook: seen.cardAtFirstLook,
    };
  } finally {
    await driver.dispose();
  }
}

function summary(build: Build, launches: readonly Launch[]): Measured {
  const times = launches.map((launch) => launch.ms);
  return {
    ...build,
    launches,
    median: median(times),
    min: Math.min(...times),
    max: Math.max(...times),
  };
}

async function measure(
  base: Build,
  head: Build,
  board: string,
  scratch: string,
): Promise<readonly [Measured, Measured]> {
  for (const build of [base, head]) {
    const warm = await launchOnce(build, board, scratch);
    console.log(`warm   ${build.name}: ${warm.ms} ms, not counted`);
  }
  const launches: [Launch[], Launch[]] = [[], []];
  for (let round = 1; round <= LAUNCHES; round += 1) {
    for (const [index, build] of [base, head].entries()) {
      const launch = await launchOnce(build, board, scratch);
      launches[index]?.push(launch);
      console.log(
        `open   ${build.name} launch ${round}: ${launch.ms} ms to the first card, ${launch.untilPage} ms of it before the page began${launch.cardAtFirstLook ? "; a card was already there at the first look" : ""}`,
      );
    }
  }
  return [summary(base, launches[0]), summary(head, launches[1])];
}

const chosen = options();
for (const line of sweepReport(await removeAbandonedRuns())) {
  console.log(line);
}
const scratch = await claimRunFolder();
let exitCode = 0;
try {
  const baseCommit = await commitOf(chosen.base);
  const headCommit = await commitOf("HEAD");
  const dirty = (await command(root, ["git", "status", "--porcelain"])).trim() !== "";
  const baseFolder = await exportCommit(baseCommit);
  const base = await buildApp("base", baseFolder, baseCommit, join(speedFolder, "target"));
  const head = await buildApp("head", root, headCommit, join(root, "target"));
  process.env.WB_E2E_WB = await cargoBuild(root, join(root, "target"), "wb", null);
  const board = join(scratch, "board");
  await plantBoard(board);
  const planted = join(board, BOARD);
  const loadBefore = load();
  console.log(`load   ${loadBefore} before the launches`);
  const [measuredBase, measuredHead] = await measure(base, head, planted, scratch);
  const loadAfter = load();
  const limit = measuredBase.min * (1 + ALLOWED_RISE);
  const verdict = measuredHead.min <= limit ? "pass" : "FAIL";
  const report = {
    probe: "open",
    notes: NOTES,
    launches: LAUNCHES,
    background: true,
    base: { ref: chosen.base, ...measuredBase },
    head: { dirty, ...measuredHead },
    limit: Math.round(limit),
    load: { before: loadBefore, after: loadAfter },
    verdict,
  };
  for (const measured of [measuredBase, measuredHead]) {
    console.log(
      `open   ${measured.name} ${measured.commit.slice(0, 7)}: median ${measured.median} ms, least ${measured.min} ms, most ${measured.max} ms`,
    );
  }
  console.log(
    `${verdict}   open: head least ${measuredHead.min} ms, base least ${measuredBase.min} ms, limit ${Math.round(limit)} ms (${ALLOWED_RISE * 100}% over the base); load ${loadAfter}`,
  );
  if (chosen.out !== null) {
    await writeFile(chosen.out, `${JSON.stringify(report, null, 2)}\n`);
  }
  exitCode = verdict === "pass" ? 0 : 1;
} catch (error) {
  exitCode = 2;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
process.exitCode = exitCode;
