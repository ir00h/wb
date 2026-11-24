import { beforeEach, describe, expect, it, vi } from "vitest";
import { keyEvent, US } from "../domain/keyboardLayouts.fixture";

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

const { input, start, useWindow } = await import("./store");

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

describe("a press during a glide", () => {
  it("ends the glide before the press goes on", () => {
    const context = {
      boardShown: true,
      viewport: { width: 800, height: 600 },
      bounds: { x: 0, y: 0, width: 4000, height: 3000 },
      cards: [],
      frames: [],
    };
    const none = { meta: false, ctrl: false, alt: false, shift: false };
    input(
      {
        type: "keyDown",
        pressed: keyEvent(US, "Digit1", { ...none, shift: true }),
        focus: "canvas",
        repeat: false,
      },
      context,
    );
    expect(useWindow.getState().gliding).toBe(true);
    input(
      {
        type: "pressed",
        at: { x: 10, y: 10 },
        button: "primary",
        target: "card",
        mods: none,
        card: null,
      },
      context,
    );
    expect(useWindow.getState().input.interaction.kind).toBe("pressing");
    expect(useWindow.getState().gliding).toBe(false);
  });
});
