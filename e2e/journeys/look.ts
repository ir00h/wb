import { readFile } from "node:fs/promises";
import type { Journey } from "../driver.ts";
import {
  departures,
  FIXTURE_WORKSPACE,
  LOOK_SPEC,
  type LookSpec,
  openGardenFixture,
  pageSize,
  readStyles,
} from "../look-page.ts";

export const look: Journey = {
  name: "the garden board looks as e2e/look.json says: colours, type, spacing and the frames' boxes",
  async run(driver) {
    const spec = JSON.parse(await readFile(LOOK_SPEC, "utf8")) as LookSpec;
    const app = await openGardenFixture(driver, FIXTURE_WORKSPACE, "asLargeAsTheScreenAllows");
    const found = departures(spec, await readStyles(app), await pageSize(app));
    if (found.length > 0) {
      throw new Error(
        `the board no longer looks as e2e/look.json says; run node e2e/look.ts <folder> --spec to state a new look on purpose:\n${found.join("\n")}`,
      );
    }
    await app.quit();
  },
};
