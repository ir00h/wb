import { useEffect, useSyncExternalStore } from "react";
import { backend } from "../bridge";
import type { Backlink, WorkspaceHit } from "../domain/outside";
import { useApp } from "./store";

type Titles = Record<string, string>;

const titles = new Map<string, Titles | null | Promise<Titles | null>>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function forgetNoteTitles(): void {
  titles.clear();
  changed();
}

export function noteTitles(board: string): Promise<Titles | null> {
  const known = titles.get(board);
  if (known !== undefined) return Promise.resolve(known);
  const reading = backend.noteTitles(board).then(
    (found) => found,
    () => null,
  );
  titles.set(board, reading);
  void reading.then((found) => {
    if (titles.get(board) === reading) {
      titles.set(board, found);
      changed();
    }
  });
  return reading;
}

export type RemoteTitle = { title: string } | "missing" | "loading";

export function useNoteTitle(board: string | null, id: string): RemoteTitle {
  const entry = useSyncExternalStore(subscribe, () =>
    board === null ? undefined : titles.get(board),
  );
  useEffect(() => {
    if (board !== null) void noteTitles(board);
  }, [board]);
  if (board === null || entry === undefined || entry instanceof Promise) return "loading";
  const title = entry?.[id];
  return title === undefined ? "missing" : { title };
}

export async function backlinksFromOtherBoards(board: string, id: string): Promise<Backlink[]> {
  try {
    return await backend.backlinks(board, id);
  } catch {
    return [];
  }
}

const SEARCH_LIMIT = 60;

export async function searchOtherBoards(text: string): Promise<WorkspaceHit[]> {
  try {
    return await backend.searchNotes(text, useApp.getState().boardId, SEARCH_LIMIT);
  } catch {
    return [];
  }
}
