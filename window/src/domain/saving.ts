import type { EditSession } from "./editSession";
import { unreachable } from "./exhaustive";
import { CAUSES, type ErrorKind } from "./notices";

export type SaveState =
  | { readonly kind: "saved" }
  | { readonly kind: "saving" }
  | { readonly kind: "conflict" }
  | { readonly kind: "failed"; readonly error: ErrorKind };

const RANK: Readonly<Record<SaveState["kind"], number>> = {
  saved: 0,
  saving: 1,
  failed: 2,
  conflict: 3,
};

function stateOf(session: EditSession): SaveState {
  const phase = session.phase;
  switch (phase.kind) {
    case "conflict":
    case "removed":
      return { kind: "conflict" };
    case "clean":
      return { kind: "saved" };
    case "saving":
    case "restoring":
      return { kind: "saving" };
    case "dirty":
      return session.failure === null
        ? { kind: "saving" }
        : { kind: "failed", error: session.failure };
    default:
      return unreachable(phase);
  }
}

export function saveStateOf(sessions: Iterable<EditSession>): SaveState {
  let worst: SaveState = { kind: "saved" };
  for (const session of sessions) {
    const state = stateOf(session);
    if (RANK[state.kind] > RANK[worst.kind]) {
      worst = state;
    }
  }
  return worst;
}

export function saveWords(state: SaveState): { readonly word: string; readonly tip: string } {
  switch (state.kind) {
    case "saved":
      return { word: "Saved", tip: "Every change is saved to your boards folder" };
    case "saving":
      return { word: "Saving", tip: "Saving…" };
    case "conflict":
      return {
        word: "Not saved",
        tip: "Not saved: another program changed or removed a note you are typing in",
      };
    case "failed":
      return { word: "Not saved", tip: `Not saved. ${CAUSES[state.error]}` };
    default:
      return unreachable(state);
  }
}
