import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SHOWN_WAIT } from "../board-page.ts";
import type { Driver, Journey, RunningApp } from "../driver.ts";
import { BOARD, plantGarden, wbPath } from "../garden.ts";

const run = promisify(execFile);
const FIRST_LISTED = "Apiary";
const NAMED = "Garden";

async function plantTwoBoards(workspace: string): Promise<void> {
  await plantGarden(workspace);
  await run(wbPath(), ["--workspace", workspace, "board", "add", FIRST_LISTED]);
}

async function opensOn(
  driver: Driver,
  env: Readonly<Record<string, string>>,
  name: string,
): Promise<RunningApp> {
  const app = await driver.launch({ prepare: plantTwoBoards, env });
  await app
    .waitFor(
      (wanted) => document.querySelector(".crumbs .crumb-current")?.textContent === wanted,
      SHOWN_WAIT,
      name,
    )
    .catch((cause: unknown) => {
      throw new Error(`the window did not open the board ${name}`, { cause });
    });
  return app;
}

export const namedBoard: Journey = {
  name: "the window opens the board the app was started with, else the first board",
  async run(driver) {
    const named = await opensOn(driver, { WB_BOARD: BOARD }, NAMED);
    await named.quit();
    const unnamed = await opensOn(driver, {}, FIRST_LISTED);
    await unnamed.quit();
  },
};
