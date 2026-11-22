import { describe, expect, it } from "vitest";
import { type CloseEvent, type Closing, NOT_CLOSING, stepClose } from "./closing";

function run(events: readonly CloseEvent["type"][]): { state: Closing; answers: number } {
  let state = NOT_CLOSING;
  let answers = 0;
  for (const type of events) {
    const next = stepClose(state, { type });
    state = next.state;
    answers += next.answer ? 1 : 0;
  }
  return { state, answers };
}

describe("closing", () => {
  it("answers a request once and is idle after the answer", () => {
    expect(run(["requested"])).toEqual({
      state: { kind: "answering", askedAgain: false },
      answers: 1,
    });
    expect(run(["requested", "answered"])).toEqual({ state: NOT_CLOSING, answers: 1 });
  });

  it("answers again once the answer on its way is given, when a request came meanwhile", () => {
    expect(run(["requested", "requested", "answered"])).toEqual({
      state: { kind: "answering", askedAgain: false },
      answers: 2,
    });
    expect(run(["requested", "requested", "answered", "answered"])).toEqual({
      state: NOT_CLOSING,
      answers: 2,
    });
  });

  it("folds many requests during one answer into one more answer", () => {
    expect(
      run(["requested", "requested", "requested", "requested", "answered", "answered"]),
    ).toEqual({
      state: NOT_CLOSING,
      answers: 2,
    });
  });
});
