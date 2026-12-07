import type { CSSProperties, RefObject } from "react";
import { useEffect } from "react";
import { boardHue } from "../domain/config";
import type { TagColour } from "../domain/tags";
import { colourOf } from "../domain/tags";
import type { Card } from "../domain/types";
import { useApp } from "../state/store";

export interface Look {
  className: string;
  style: CSSProperties;
  label: string | null;
}

export const hueStyle = (hue: number): CSSProperties => ({ ["--hue" as string]: hue });

export function lookOf(card: Card, colours: readonly TagColour[], boardHue?: number): Look {
  if (card.kind === "board" && boardHue !== undefined)
    return { className: "tinted", style: hueStyle(boardHue), label: "board" };
  const colour = colourOf(card, colours);
  if (colour?.hue !== undefined)
    return { className: "tinted", style: hueStyle(colour.hue), label: colour.tag };
  const className = !colour && card.kind === "board" ? "board-colour" : "";
  return { className, style: {}, label: colour?.tag ?? card.kind ?? null };
}

export function useBoardTint(element: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let shown: number | undefined | null = null;
    const follow = () => {
      const hue = boardHue(useApp.getState().config);
      const node = element.current;
      if (hue === shown || !node) return;
      shown = hue;
      node.classList.toggle("has-board-hue", hue !== undefined);
      if (hue === undefined) node.style.removeProperty("--hue");
      else node.style.setProperty("--hue", String(hue));
    };
    follow();
    return useApp.subscribe(follow);
  }, [element]);
}
