import type { Node } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import { preserveBlocks, splitBlocks } from "../../domain/preserve";

export const OUTSIDE = "whiteboard-outside";

export const byOwner = (transactions: readonly Transaction[]): boolean =>
  transactions.some(
    (tr) => tr.docChanged && !tr.getMeta(OUTSIDE) && !tr.getMeta("appendedTransaction"),
  );

export class NoteText {
  private original;
  private baseline;
  known: string;

  constructor(text: string, baseline: string) {
    this.original = splitBlocks(text);
    this.baseline = splitBlocks(baseline);
    this.known = text;
  }

  written(markdown: string): string | null {
    const text = preserveBlocks(this.original, this.baseline, markdown);
    if (text === this.known) return null;
    this.known = text;
    return text;
  }

  reset(text: string, baseline: string): void {
    this.original = splitBlocks(text);
    this.baseline = splitBlocks(baseline);
    this.known = text;
  }
}

export function followTransaction(state: EditorState, next: Node): Transaction | null {
  const start = state.doc.content.findDiffStart(next.content);
  if (start === null) return null;
  const ends = state.doc.content.findDiffEnd(next.content);
  if (!ends) return null;
  let { a: endA, b: endB } = ends;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  const tr = state.tr.setMeta(OUTSIDE, true).setMeta("addToHistory", false);
  tr.replace(start, endA, next.slice(start, endB));
  if (!tr.doc.eq(next)) tr.replaceWith(0, tr.doc.content.size, next.content);
  return tr;
}
