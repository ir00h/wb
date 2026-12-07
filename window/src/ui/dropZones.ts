import { isWithin, membership, sectionOfCard } from "../domain/geometry";
import type { Node } from "../domain/placement";
import { containerCards } from "../domain/placement";
import type { NoteRef } from "../domain/transfer";
import { linkTo } from "../domain/transfer";
import { addToStack } from "../state/actions";
import { currentBoard, useApp } from "../state/store";
import { moveInOutline } from "../state/transfer";
import type { Carried, DropZone, Landing } from "./dragOut";
import { addDropZone } from "./dragOut";
import { editorViewAt } from "./editorViews";

function nodesOf(what: Carried): Node[] {
  const boardId = useApp.getState().boardId;
  const board = currentBoard();
  if ("section" in what)
    return what.section.board === boardId && board.sections[what.section.id]
      ? [{ kind: "section", id: what.section.id }]
      : [];
  return what.notes
    .filter((ref) => {
      const card = board.cards[ref.id];
      return ref.board === boardId && card && !card.deleted;
    })
    .map((ref) => ({ kind: "card", id: ref.id }));
}

const takesSection = (parent: string, id: string): boolean =>
  parent !== id && !isWithin(membership(currentBoard()), parent, id);

const into = (
  nodes: Node[],
  parent: string | null,
  element: Element,
  index?: number,
  className = "drop-into",
): Landing | null => {
  const moving =
    parent === null
      ? nodes
      : nodes.filter((node) => node.kind === "card" || takesSection(parent, node.id));
  if (!moving.length) return null;
  return {
    effect: "move",
    mark: { element, className },
    drop: () => void moveInOutline(moving, parent, index),
  };
};

export const outlineZone: DropZone = {
  name: "outline",
  at(target, what, point) {
    if (!target.closest(".outline-rows")) return null;
    const nodes = nodesOf(what);
    if (!nodes.length) return null;
    const cardRow = target.closest<HTMLElement>("[data-row-card]");
    if (cardRow) {
      if (nodes.some((node) => node.kind === "section")) return null;
      const id = cardRow.dataset.rowCard;
      if (id === undefined) return null;
      const board = currentBoard();
      const card = board.cards[id];
      if (!card) return null;
      const section = sectionOfCard(board, id);
      const moving = new Set(nodes.map((node) => node.id));
      const others = containerCards(board, section, card.stack ?? null).filter(
        (other) => !moving.has(other),
      );
      const box = cardRow.getBoundingClientRect();
      const after = point.y > box.top + box.height / 2;
      const index = moving.has(id) ? undefined : others.indexOf(id) + (after ? 1 : 0);
      if (index === undefined) return null;
      return into(nodes, section, cardRow, index, after ? "drop-after" : "drop-before");
    }
    const sectionRow = target.closest<HTMLElement>("[data-row-section]");
    if (sectionRow) {
      const sectionId = sectionRow.dataset.rowSection;
      return sectionId === undefined ? null : into(nodes, sectionId, sectionRow);
    }
    const heading = target.closest(".outline-heading.loose");
    if (heading) return into(nodes, null, heading);
    if (target.classList.contains("outline-rows")) return into(nodes, null, target);
    return null;
  },
};

export const stackDrop: { add: ((cards: string[], onto: string) => void) | null } = {
  add: addToStack,
};

export const stackZone: DropZone = {
  name: "stack",
  at(target, what) {
    const stack = target.closest<HTMLElement>("[data-drop-stack]");
    const add = stackDrop.add;
    const stackId = stack?.dataset.dropStack;
    if (!stack || stackId === undefined || !add) return null;
    const cards = nodesOf(what)
      .filter((node) => node.kind === "card")
      .map((node) => node.id);
    if (!cards.length) return null;
    return {
      effect: "move",
      mark: { element: stack, className: "drop-into" },
      drop: () => add(cards, stackId),
    };
  },
};

export const editorZone: DropZone = {
  name: "editor",
  at(target, what, point) {
    if ("section" in what) return null;
    const view = editorViewAt(target);
    const type = view?.state.schema.nodes.note_link;
    const boardId = useApp.getState().boardId;
    if (!view || !type || !boardId || !view.editable) return null;
    const refs: NoteRef[] = what.notes;
    return {
      effect: "link",
      mark: { element: view.dom, className: "drop-link" },
      drop() {
        const at =
          view.posAtCoords({ left: point.x, top: point.y })?.pos ?? view.state.selection.to;
        const { schema } = view.state;
        const nodes = refs.flatMap((ref, index) => [
          ...(index ? [schema.text(" ")] : []),
          type.create({ raw: linkTo(ref, boardId) }),
        ]);
        view.dispatch(view.state.tr.insert(at, nodes).scrollIntoView());
        view.focus();
      },
    };
  },
};

addDropZone(editorZone);
addDropZone(stackZone);
addDropZone(outlineZone);
