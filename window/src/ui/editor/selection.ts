import type { Node } from "@milkdown/kit/prose/model";
import type { EditorState } from "@milkdown/kit/prose/state";
import { NodeSelection, Plugin } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function drawnRange(state: EditorState): { from: number; to: number } | null {
  const { selection } = state;
  if (selection.empty || selection instanceof NodeSelection || "$anchorCell" in selection)
    return null;
  return { from: selection.from, to: selection.to };
}

const piecesOf = (range: Range): DOMRect[] =>
  [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5);

function linesOf(block: HTMLElement): Box[] {
  const all = document.createRange();
  all.selectNodeContents(block);
  const outer = block.getBoundingClientRect();
  const lines: Box[] = [];
  for (const rect of piecesOf(all).sort((a, b) => a.top - b.top)) {
    const middle = (rect.top + rect.bottom) / 2;
    const line = lines.find((l) => middle >= l.top && middle <= l.bottom);
    if (line) {
      line.top = Math.min(line.top, rect.top);
      line.bottom = Math.max(line.bottom, rect.bottom);
    } else lines.push({ left: outer.left, right: outer.right, top: rect.top, bottom: rect.bottom });
  }
  if (!lines.length)
    return [{ left: outer.left, right: outer.right, top: outer.top, bottom: outer.bottom }];
  const step = outer.height / lines.length;
  const even = lines.every((line, i) => {
    const middle = (line.top + line.bottom) / 2;
    return middle > outer.top + i * step && middle < outer.top + (i + 1) * step;
  });
  return lines.map((line, i) => ({
    ...line,
    top:
      i === 0
        ? outer.top
        : even
          ? outer.top + i * step
          : ((lines[i - 1]?.bottom ?? line.top) + line.top) / 2,
    bottom:
      i === lines.length - 1
        ? outer.bottom
        : even
          ? outer.top + (i + 1) * step
          : (line.bottom + (lines[i + 1]?.top ?? line.bottom)) / 2,
  }));
}

function bandsOf(
  view: EditorView,
  block: HTMLElement,
  from: number,
  to: number,
  more: boolean,
): Box[] {
  const lines = linesOf(block);
  const spans: (Box | null)[] = lines.map(() => null);
  const lineAt = (y: number) => {
    const at = lines.findIndex((line) => y >= line.top && y <= line.bottom);
    return at >= 0 ? at : y < (lines[0]?.top ?? y) ? 0 : lines.length - 1;
  };
  const widen = (i: number, left: number, right: number) => {
    const span = spans[i];
    const line = lines[i];
    if (!line) return;
    spans[i] = span
      ? { ...span, left: Math.min(span.left, left), right: Math.max(span.right, right) }
      : { ...line, left, right };
  };
  if (to > from) {
    const start = view.domAtPos(from);
    const end = view.domAtPos(to);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    for (const rect of piecesOf(range))
      widen(lineAt((rect.top + rect.bottom) / 2), rect.left, rect.right);
  }
  if (more) {
    const end = view.coordsAtPos(to);
    const room = parseFloat(getComputedStyle(block).fontSize) * 0.3;
    const i = lineAt((end.top + end.bottom) / 2);
    const right = spans[i]?.right ?? end.left;
    widen(i, right, right + room);
  }
  return spans.filter((span): span is Box => !!span);
}

function selectionBands(view: EditorView, from: number, to: number): Box[] {
  const blocks: { node: Node; pos: number }[] = [];
  view.state.doc.nodesBetween(from, to, (node: Node, pos: number) => {
    if (!node.isBlock) return false;
    if (node.isTextblock || node.isAtom) blocks.push({ node, pos });
    return !node.isTextblock && !node.isAtom;
  });
  const bands: (Box[] | null)[] = blocks.map(({ node, pos }, i) => {
    const block = view.nodeDOM(pos);
    if (!node.isTextblock || node.type.spec.code || !(block instanceof HTMLElement)) return null;
    const start = pos + 1;
    const end = start + node.content.size;
    return bandsOf(view, block, Math.max(from, start), Math.min(to, end), i < blocks.length - 1);
  });
  for (let i = 1; i < bands.length; i++) {
    const prev = bands[i - 1];
    const above = prev?.[prev.length - 1];
    const below = bands[i]?.[0];
    if (
      !above ||
      !below ||
      below.top <= above.bottom ||
      below.top - above.bottom > below.bottom - below.top
    )
      continue;
    above.bottom = below.top = (above.bottom + below.top) / 2;
  }
  return bands.flatMap((band) => band ?? []);
}

class SelectionLayer {
  private readonly layer = document.createElement("div");
  private readonly resized =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.draw());
  private readonly refocused = () => this.draw();

  constructor(private readonly view: EditorView) {
    this.layer.className = "selection-layer";
    this.layer.setAttribute("aria-hidden", "true");
    view.dom.before(this.layer);
    this.resized?.observe(view.dom);
    view.dom.parentElement?.addEventListener("focusin", this.refocused);
    view.dom.parentElement?.addEventListener("focusout", this.refocused);
    this.draw();
  }

  update(view: EditorView, before: EditorState) {
    if (
      !view.state.selection.eq(before.selection) ||
      view.state.doc !== before.doc ||
      this.layer.childElementCount
    )
      this.draw();
  }

  private draw() {
    const { view, layer } = this;
    const range = drawnRange(view.state);
    const focused = view.hasFocus() || !!view.dom.parentElement?.contains(document.activeElement);
    const measurable = view.dom.isConnected && "getClientRects" in Range.prototype;
    const bands = range && focused && measurable ? selectionBands(view, range.from, range.to) : [];
    const dom = view.dom;
    const look = getComputedStyle(dom);
    const cut = look.overflowY !== "visible";
    Object.assign(layer.style, {
      left: `${dom.offsetLeft}px`,
      top: `${dom.offsetTop}px`,
      width: `${dom.offsetWidth}px`,
      height: `${dom.offsetHeight}px`,
      overflow: cut ? "hidden" : "",
      fontSize: cut ? look.fontSize : "",
      maskImage: cut ? look.maskImage || look.webkitMaskImage : "",
      webkitMaskImage: cut ? look.webkitMaskImage || look.maskImage : "",
    });
    const origin = layer.getBoundingClientRect();
    const scale = dom.offsetWidth ? dom.getBoundingClientRect().width / dom.offsetWidth : 1;
    const pixel = window.devicePixelRatio || 1;
    const snap = (value: number) => Math.round(value * pixel) / pixel / scale;
    while (layer.childElementCount > bands.length) layer.lastElementChild?.remove();
    while (layer.childElementCount < bands.length) layer.append(document.createElement("div"));
    bands.forEach((band, i) => {
      const left = snap(band.left - origin.left);
      const top = snap(band.top - origin.top);
      const piece = layer.children[i] as HTMLElement;
      piece.style.cssText = `left:${left}px;top:${top}px;width:${snap(band.right - origin.left) - left}px;height:${snap(band.bottom - origin.top) - top}px`;
    });
  }

  destroy() {
    this.resized?.disconnect();
    this.view.dom.parentElement?.removeEventListener("focusin", this.refocused);
    this.view.dom.parentElement?.removeEventListener("focusout", this.refocused);
    this.layer.remove();
  }
}

function coveredBlocks(state: EditorState): DecorationSet | null {
  const range = drawnRange(state);
  if (!range) return null;
  const covered: Decoration[] = [];
  state.doc.nodesBetween(range.from, range.to, (node, pos) => {
    if (!node.isBlock) return false;
    if (node.type.spec.code || node.isAtom) {
      covered.push(Decoration.node(pos, pos + node.nodeSize, { class: "in-selection" }));
      return false;
    }
    return !node.isTextblock;
  });
  return covered.length ? DecorationSet.create(state.doc, covered) : null;
}

export const selectionLook = $prose(
  () =>
    new Plugin({
      view: (view) => new SelectionLayer(view),
      props: { decorations: coveredBlocks },
    }),
);
