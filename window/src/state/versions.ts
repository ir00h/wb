import { backend } from "../bridge";
import type { NoteContent } from "../domain/types";
import { stepVersion } from "../domain/versions";
import type { HeadMove } from "./session";
import { headMoved, saveNow } from "./session";
import type { AppState, VersionsView } from "./store";
import { useApp } from "./store";

export function versionsShown(
  state: Pick<AppState, "versions" | "boardId" | "open">,
): VersionsView | null {
  const view = state.versions;
  return view &&
    view.board === state.boardId &&
    state.open?.type === "card" &&
    state.open.id === view.note
    ? view
    : null;
}

const current = () => versionsShown(useApp.getState());

function update(board: string, note: string, recipe: (view: VersionsView) => void): void {
  useApp.setState((state) => {
    const view = versionsShown(state);
    if (view && view.board === board && view.note === note) recipe(view);
  });
}

const failed = (board: string, note: string) => (error: unknown) =>
  update(board, note, (view) => {
    view.error = String(error);
  });

export async function openVersions(): Promise<void> {
  const { boardId: board, open } = useApp.getState();
  if (!board || open?.type !== "card") return;
  const note = open.id;
  await saveNow();
  await backend.sealNote(board, note).catch(() => undefined);
  const history = await backend.noteHistory(board, note).catch(() => null);
  const still = useApp.getState();
  if (!history || still.boardId !== board || still.open?.type !== "card" || still.open.id !== note)
    return;
  const shown = history.head ?? history.versions[history.versions.length - 1]?.v ?? "";
  useApp.setState({
    versions: { board, note, history, shown, content: null, merging: null, error: "" },
    editing: null,
  });
  if (shown) await showVersion(shown);
}

export function closeVersions(): void {
  useApp.setState({ versions: null });
}

export function toggleVersions(): void {
  if (current()) closeVersions();
  else void openVersions();
}

export async function showVersion(v: string): Promise<void> {
  const view = current();
  if (!view || view.merging) return;
  const { board, note } = view;
  update(board, note, (shown) => Object.assign(shown, { shown: v, content: null, error: "" }));
  const content = await backend.noteVersion(board, note, v).catch(failed(board, note));
  if (content)
    update(board, note, (shown) => {
      if (shown.shown === v) shown.content = content;
    });
}

export function stepVersions(by: number): boolean {
  const view = current();
  const next = view && !view.merging ? stepVersion(view.history, view.shown, by) : null;
  if (!next) return false;
  void showVersion(next);
  return true;
}

export async function rereadVersions(): Promise<void> {
  const view = current();
  if (!view) return;
  const { board, note } = view;
  const history = await backend.noteHistory(board, note).catch(() => null);
  if (history)
    update(board, note, (shown) => {
      shown.history = history;
    });
}

async function moved(
  view: VersionsView,
  from: string | null,
  to: string | null,
  content: NoteContent,
): Promise<void> {
  const { board, note } = view;
  const move: HeadMove = { board, note, from: from ?? "", to: to ?? "" };
  if (from) headMoved(move, content);
  const history = await backend.noteHistory(board, note);
  move.to ||= history.head ?? "";
  update(board, note, (shown) =>
    Object.assign(shown, {
      history,
      shown: history.head ?? move.to,
      content,
      merging: null,
      error: "",
    }),
  );
}

export async function makeHead(v?: string): Promise<boolean> {
  const view = current();
  const to = v ?? view?.shown;
  if (!view || !to || view.merging) return false;
  const { board, note } = view;
  try {
    const from = (await backend.noteHistory(board, note)).head;
    if (from === to) return false;
    const content = await backend.setHead(board, note, to);
    await moved(view, from, to, content);
    return true;
  } catch (error) {
    failed(board, note)(error);
    return false;
  }
}

export async function startMerge(): Promise<void> {
  const view = current();
  const head = view?.history.head;
  if (!view || !head || view.shown === head || view.merging) return;
  const { board, note } = view;
  const draft = await backend.mergeDraft(board, note, head, view.shown).catch(failed(board, note));
  if (draft) update(board, note, (shown) => Object.assign(shown, { merging: draft, error: "" }));
}

export function cancelMerge(): void {
  const view = current();
  if (view)
    update(view.board, view.note, (shown) => {
      shown.merging = null;
    });
}

export async function saveMerge(text: string): Promise<boolean> {
  const view = current();
  const draft = view?.merging;
  if (!view || !draft) return false;
  const { board, note } = view;
  try {
    const content = await backend.mergeVersions(board, note, draft.a, draft.b, text);
    await moved(view, draft.a, null, content);
    return true;
  } catch (error) {
    failed(board, note)(error);
    return false;
  }
}

export function leaveVersions(): void {
  if (current()?.merging) cancelMerge();
  else closeVersions();
}
