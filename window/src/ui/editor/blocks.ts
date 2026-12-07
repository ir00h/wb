import { joinTextblockBackward } from "@milkdown/kit/prose/commands";
import { keymap } from "@milkdown/kit/prose/keymap";
import type { Node, ResolvedPos } from "@milkdown/kit/prose/model";
import { liftListItem, sinkListItem } from "@milkdown/kit/prose/schema-list";
import {
  type Command,
  type EditorState,
  Plugin,
  Selection,
  TextSelection,
  type Transaction,
} from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

const LISTS = new Set(["bullet_list", "ordered_list"]);

function kindOf(list: Node): string | null {
  if (!LISTS.has(list.type.name)) return null;
  if (list.type.name === "ordered_list") return "ordered";
  return list.firstChild && list.firstChild.attrs.checked != null ? "task" : "bullet";
}

function caretAtStart(state: EditorState): ResolvedPos | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  return $from.parentOffset === 0 && $from.parent.isTextblock ? $from : null;
}

const firstLineOfItem = ($at: ResolvedPos): boolean =>
  $at.depth >= 2 && $at.node(-1).type.name === "list_item" && $at.index(-1) === 0;

function textblockBefore(state: EditorState, $at: ResolvedPos): Node | null {
  const start = $at.before();
  let found: Node | null = null;
  state.doc.nodesBetween(0, start, (node, pos) => {
    if (node.isTextblock && pos + node.nodeSize <= start) found = node;
    return !node.isTextblock;
  });
  return found;
}

export const backspace: Command = (state, dispatch, view) => {
  const $at = caretAtStart(state);
  if (!$at) return false;
  if (firstLineOfItem($at)) {
    const item = state.schema.nodes.list_item;
    return item ? liftListItem(item)(state, dispatch) : false;
  }
  if ($at.parent.type.name !== "paragraph") return false;
  const above = textblockBefore(state, $at);
  if (!above || above.type.spec.code) return false;
  return joinTextblockBackward(state, dispatch, view);
};

export const tab: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "list_item") {
      const item = state.schema.nodes.list_item;
      if (item) sinkListItem(item)(state, dispatch);
      return true;
    }
    if (name === "table_cell" || name === "table_header" || $from.node(depth).type.spec.code)
      return false;
  }
  return true;
};

export function leavesAtStart(view: EditorView, key: "ArrowUp" | "Backspace"): boolean {
  const { selection, doc } = view.state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const { $head } = selection;
  if ($head.start() !== Selection.atStart(doc).$head.start()) return false;
  if (key === "Backspace") return $head.parentOffset === 0 && $head.depth === 1;
  if ($head.parentOffset === 0) return true;
  try {
    return view.endOfTextblock("up");
  } catch {
    return false;
  }
}

export function joinLists(state: EditorState): Transaction | null {
  const joins: [number, number][] = [];
  const among = (node: Node, at: number) => {
    let previous: Node | null = null;
    node.forEach((child) => {
      if (previous && kindOf(previous) && kindOf(previous) === kindOf(child))
        joins.push([at - previous.nodeSize, at]);
      previous = child;
      at += child.nodeSize;
    });
  };
  among(state.doc, 0);
  state.doc.descendants((node, pos) => {
    if (node.isTextblock || node.isLeaf) return false;
    among(node, pos + 1);
    return true;
  });
  if (!joins.length) return null;
  const tr = state.tr;
  for (const [start, at] of joins.sort((a, b) => b[1] - a[1])) {
    tr.join(at);
    if (tr.doc.nodeAt(start)?.attrs.spread !== false) tr.setNodeAttribute(start, "spread", false);
  }
  return tr;
}

const blockKeys = $prose(() => keymap({ Backspace: backspace, Tab: tab }));

const listJoining = $prose(
  () =>
    new Plugin({
      appendTransaction: (transactions, _before, state) =>
        transactions.some((tr) => tr.docChanged) ? joinLists(state) : null,
    }),
);

export const blockBehaviour = [blockKeys, listJoining];
