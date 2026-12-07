import assert from "node:assert/strict";
import { editorText, launchGarden, openEditor } from "../board-page.ts";
import type { Journey } from "../driver.ts";

const STAYS_MS = 1_000;
const WRONG_TOKEN = "0".repeat(64);
const REFUSED = 401;

type Attempt = { readonly route: string; readonly body: string | null };

const ATTEMPTS: readonly Attempt[] = [
  { route: "/type", body: "X" },
  { route: "/key", body: "Escape" },
  { route: "/evaluate", body: "document.body.textContent = 'taken'; return null;" },
  { route: "/close", body: null },
  { route: "/terminate", body: null },
  { route: "/quit", body: null },
];

const WITHOUT_TOKEN: Readonly<Record<string, string>> = {};
const WITH_WRONG_TOKEN: Readonly<Record<string, string>> = {
  authorization: `Bearer ${WRONG_TOKEN}`,
};

export const channelToken: Journey = {
  name: "the channel answers only the program that started the app",
  async run(driver) {
    const { app, garden } = await launchGarden(driver);
    const note = garden.notes.plants;
    await openEditor(app, note);
    const before = await editorText(app, note);
    for (const headers of [WITHOUT_TOKEN, WITH_WRONG_TOKEN]) {
      for (const { route, body } of ATTEMPTS) {
        const response = await fetch(`${app.address}${route}`, { method: "POST", headers, body });
        assert.equal(
          response.status,
          REFUSED,
          `POST ${route} ${headers.authorization === undefined ? "without a token" : "with a wrong token"} was not refused: ${response.status} ${await response.text()}`,
        );
      }
      const read = await fetch(`${app.address}/window`, { headers });
      assert.equal(read.status, REFUSED, "GET /window was answered without the token");
    }
    assert.equal(
      await app.exited(STAYS_MS),
      false,
      "a request without the right token ended the app",
    );
    assert.deepEqual(
      await editorText(app, note),
      before,
      "a request without the right token changed the editor",
    );
    assert.ok(
      await app.evaluate(() => document.querySelector("[data-card]") !== null),
      "a request without the right token changed the page",
    );
  },
};
