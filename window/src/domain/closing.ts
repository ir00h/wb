export type Closing =
  | { readonly kind: "idle" }
  | { readonly kind: "answering"; readonly askedAgain: boolean };

export type CloseEvent = { readonly type: "requested" } | { readonly type: "answered" };

export type CloseStep = {
  readonly state: Closing;
  readonly answer: boolean;
};

export const NOT_CLOSING: Closing = { kind: "idle" };

const ANSWERING: Closing = { kind: "answering", askedAgain: false };

export function stepClose(state: Closing, event: CloseEvent): CloseStep {
  switch (event.type) {
    case "requested":
      return state.kind === "idle"
        ? { state: ANSWERING, answer: true }
        : { state: { kind: "answering", askedAgain: true }, answer: false };
    case "answered":
      return state.kind === "answering" && state.askedAgain
        ? { state: ANSWERING, answer: true }
        : { state: NOT_CLOSING, answer: false };
  }
}
