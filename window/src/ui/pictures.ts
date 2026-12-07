import { useEffect, useState } from "react";
import { readPicture } from "../state/outside";
import { useApp } from "../state/store";

const cache = new Map<string, Promise<string>>();
const RETRY = 1500;

function load(board: string, name: string): Promise<string> {
  const key = `${board}/${name}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const loading = readPicture(board, name).then((blob) => URL.createObjectURL(blob));
  loading.catch(() => cache.get(key) === loading && cache.delete(key));
  cache.set(key, loading);
  return loading;
}

const assetName = (ref: string): string | null =>
  /^assets\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(ref)?.[1] ?? null;

export async function pictureUrl(ref: string): Promise<string | null> {
  if (/^https?:\/\//i.test(ref)) return ref;
  const board = useApp.getState().boardId;
  const name = assetName(ref);
  return board && name ? load(board, name).catch(() => null) : null;
}

export function usePicture(ref: string): string | null {
  const board = useApp((state) => state.boardId);
  const web = /^https?:\/\//i.test(ref);
  const [url, setUrl] = useState<string | null>(web ? ref : null);

  useEffect(() => {
    if (web) return setUrl(ref);
    const name = assetName(ref);
    if (!board || !name) return setUrl(null);
    let current = true;
    let retry: number | undefined;
    const show = (again: boolean) =>
      load(board, name).then(
        (loaded) => current && setUrl(loaded),
        () => {
          if (!current) return;
          setUrl(null);
          if (again) retry = window.setTimeout(() => show(false), RETRY);
        },
      );
    show(true);
    return () => {
      current = false;
      window.clearTimeout(retry);
    };
  }, [board, ref, web]);

  return url;
}
