import type { CardHeights } from "./geometry";
import {
  cardRect,
  centre,
  isWithin,
  liveCards,
  membership,
  parentSection,
  sectionOfCard,
  sectionUnderCard,
  sectionUnderSection,
} from "./geometry";
import type { Node } from "./placement";
import { dropCards, dropSection, moveNode } from "./placement";
import { joinStack, reorderInStack, stacksOf, unstack } from "./stacks";
import type { Board } from "./types";

export type DropTarget =
  | { kind: "section"; id: string }
  | { kind: "board" }
  | { kind: "stack"; onto: string };

export interface Drop {
  node: Node;
  target: DropTarget;
  by: string;
  changes: boolean;
}

export interface Resolver {
  name: string;
  resolve(
    board: Board,
    heights: CardHeights,
    node: Node,
    moving: ReadonlySet<string>,
  ): DropTarget | null;
}

const asTarget = (section: string | null): DropTarget =>
  section ? { kind: "section", id: section } : { kind: "board" };

export const geometric: Resolver = {
  name: "geometric",
  resolve(board, heights, node) {
    if (node.kind === "card")
      return board.cards[node.id] ? asTarget(sectionUnderCard(board, node.id, heights)) : null;
    if (!board.sections[node.id]) return null;
    const members = membership(board);
    const inside = new Set(
      Object.keys(board.sections).filter((other) => isWithin(members, other, node.id)),
    );
    return asTarget(sectionUnderSection(board.sections, node.id, inside));
  },
};

const STACK_INSET = 0.2;

export const stacking: Resolver = {
  name: "stack",
  resolve(board, heights, node, moving) {
    const moved = node.kind === "card" ? board.cards[node.id] : undefined;
    if (!moved) return null;
    const at = centre(cardRect(moved, heights(node.id)));
    for (const [id, card] of liveCards(board)) {
      if (moving.has(id)) continue;
      const r = cardRect(card, heights(id));
      const [dx, dy] = [r.w * STACK_INSET, r.h * STACK_INSET];
      if (at.x > r.x + dx && at.x < r.x + r.w - dx && at.y > r.y + dy && at.y < r.y + r.h - dy)
        return { kind: "stack", onto: id };
    }
    return null;
  },
};

export const RESOLVERS: Resolver[] = [stacking, geometric];

function current(board: Board, node: Node): DropTarget {
  return asTarget(
    node.kind === "card" ? sectionOfCard(board, node.id) : parentSection(board.sections, node.id),
  );
}

const same = (a: DropTarget, b: DropTarget): boolean =>
  a.kind === b.kind &&
  (a.kind !== "section" || a.id === (b as { id: string }).id) &&
  (a.kind !== "stack" || a.onto === (b as { onto: string }).onto);

export function resolveDrop(
  board: Board,
  heights: CardHeights,
  nodes: readonly Node[],
  resolvers: readonly Resolver[] = RESOLVERS,
): Drop[] {
  const drops: Drop[] = [];
  const moving = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    for (const resolver of resolvers) {
      const target = resolver.resolve(board, heights, node, moving);
      if (!target) continue;
      drops.push({ node, target, by: resolver.name, changes: !same(target, current(board, node)) });
      break;
    }
  }
  return drops;
}

export const dropTargets = (drops: readonly Drop[]): string[] => [
  ...new Set(
    drops
      .filter((drop) => drop.changes && drop.target.kind === "section")
      .map((drop) => (drop.target as { id: string }).id),
  ),
];

export function applyDrop(board: Board, heights: CardHeights, drops: readonly Drop[]): boolean {
  let changed = false;
  const moving = new Set(drops.map((drop) => drop.node.id));
  const { ofCard } = stacksOf(board);
  const off = drops.filter((drop) => {
    const stack = drop.node.kind === "card" ? ofCard.get(drop.node.id) : undefined;
    if (!stack || stack.cards.every((id) => moving.has(id))) return false;
    return !(drop.target.kind === "stack" && ofCard.get(drop.target.onto) === stack);
  });
  changed =
    unstack(
      board,
      heights,
      off.map((drop) => drop.node.id),
      true,
    ) || changed;
  for (const drop of drops) {
    if (drop.target.kind !== "stack") continue;
    const onto = drop.target.onto;
    const stack = ofCard.get(onto);
    if (stack && stack === ofCard.get(drop.node.id))
      changed = reorderInStack(board, drop.node.id, stack.cards.indexOf(onto)) || changed;
    else changed = joinStack(board, heights, [drop.node.id], onto) || changed;
  }
  const placed = drops.filter((drop) => drop.by === geometric.name);
  const cards = placed.filter((drop) => drop.node.kind === "card").map((drop) => drop.node.id);
  if (cards.length) changed = dropCards(board, heights, cards).length > 0 || changed;
  for (const drop of placed)
    if (drop.node.kind === "section") changed = dropSection(board, drop.node.id) || changed;
  for (const drop of drops) {
    if (drop.by === geometric.name || drop.target.kind === "stack" || !drop.changes) continue;
    const parent = drop.target.kind === "section" ? drop.target.id : null;
    changed = moveNode(board, heights, drop.node, parent) || changed;
  }
  return changed;
}
