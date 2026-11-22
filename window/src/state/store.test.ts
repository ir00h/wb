import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (payload: unknown) => void;

const shell = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  answers: [] as { readonly answer: unknown; readonly reply: () => void }[],
}));

vi.mock("../bridge/desktop", () => ({
  runsInDesktopShell: () => true,
  listen: (name: string, handler: Handler) => {
    shell.handlers.set(name, handler);
    return () => shell.handlers.delete(name);
  },
  call: (kind: string, args: unknown) => {
    if (kind === "answerClose") {
      return new Promise((resolve) => {
        shell.answers.push({
          answer: args,
          reply: () => resolve({ kind: "replied", reply: null }),
        });
      });
    }
    return Promise.resolve({
      kind: "failed",
      failure: { kind: "boardNotFound", message: "there is no board `garden` in this workspace" },
    });
  },
}));

const { start } = await import("./store");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function askToClose(): void {
  const handler = shell.handlers.get("closeRequested");
  if (handler === undefined) {
    throw new Error("the window does not listen for close requests");
  }
  handler(null);
}

describe("answering a request to close", () => {
  beforeEach(async () => {
    await start();
    for (const pending of shell.answers.splice(0)) {
      pending.reply();
    }
    await settle();
  });

  it("answers a request that arrives while the answer to the one before is on its way", async () => {
    askToClose();
    await settle();
    expect(shell.answers).toHaveLength(1);
    askToClose();
    await settle();
    expect(shell.answers).toHaveLength(1);
    shell.answers[0]?.reply();
    await settle();
    expect(shell.answers).toHaveLength(2);
    shell.answers[1]?.reply();
    await settle();
    expect(shell.answers).toHaveLength(2);
  });

  it("answers many requests in a row with one answer after the one on its way", async () => {
    askToClose();
    askToClose();
    askToClose();
    await settle();
    expect(shell.answers).toHaveLength(1);
    shell.answers[0]?.reply();
    await settle();
    expect(shell.answers).toHaveLength(2);
    shell.answers[1]?.reply();
    await settle();
    expect(shell.answers).toHaveLength(2);
  });
});
