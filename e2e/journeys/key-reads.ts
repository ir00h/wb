import assert from "node:assert/strict";
import type { Journey } from "../driver.ts";
import { keyReads, listedSources, programOf, SEEDS, seedSource } from "../key-reads.ts";

export const keyReadsOnlyInTheTable: Journey = {
  name: "no file of the window but the table of commands reads a key",
  async run() {
    const sources = listedSources();
    assert.ok(sources.includes("window/src/domain/commands.ts"), "git lists no table of commands");
    assert.ok(sources.includes("window/src/ui/windowKeys.ts"), "git lists no key listener");
    const base = programOf({});
    assert.deepEqual(keyReads(base), [], "a file outside the table reads a key");
    const missed = SEEDS.filter((seed) => {
      const found = keyReads(programOf({ [seed.path]: seedSource(seed) }, base));
      return found.length === 0 || !found.every((line) => line.startsWith(`${seed.path}:`));
    }).map((seed) => seed.name);
    assert.deepEqual(missed, [], "the check let a key read through");
  },
};
