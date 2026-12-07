import type { List, Root } from "mdast";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import type { PluggableList } from "unified";

export const GFM_STYLE = { tablePipeAlign: false };

type Parent = { type: string; children?: Parent[] };

export function listKind(node: { type: string }): string | null {
  if (node.type !== "list") return null;
  const list = node as List;
  if (list.ordered) return "ordered";
  return list.children[0] && typeof list.children[0].checked === "boolean" ? "task" : "bullet";
}

export function joinAdjacentLists(tree: Root): void {
  const visit = (node: Parent) => {
    if (!node.children) return;
    const children: Parent[] = [];
    for (const child of node.children) {
      const previous = children[children.length - 1];
      if (previous && listKind(previous) && listKind(previous) === listKind(child)) {
        const [joined, next] = [previous as List, child as List];
        joined.children.push(...next.children);
        joined.spread = false;
        if (joined.position && next.position)
          joined.position = { ...joined.position, end: next.position.end };
      } else children.push(child);
    }
    node.children = children;
    children.forEach(visit);
  };
  visit(tree);
}

export function remarkJoinLists() {
  return (tree: Root) => joinAdjacentLists(tree);
}

export const NOTE_REMARK: PluggableList = [[remarkGfm, GFM_STYLE], remarkBreaks, remarkJoinLists];
