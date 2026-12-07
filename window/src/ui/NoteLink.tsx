import type { KeyboardEvent } from "react";
import type { ExtraProps } from "react-markdown";
import type rehypeRaw from "rehype-raw";
import { isWellFormed, parseLinks } from "../domain/links";
import { cardLabel } from "../domain/text";
import type { RemoteTitle } from "../state/links";
import { useNoteTitle } from "../state/links";
import type { AppState } from "../state/store";
import { useApp } from "../state/store";
import { followLink } from "./navigate";

type Root = Parameters<NonNullable<ReturnType<typeof rehypeRaw>>>[0];
type RootContent = Root["children"][number];
type Element = NonNullable<ExtraProps["node"]>;
type ElementContent = Element["children"][number];

const NOT_LINKED = new Set(["code", "pre", "a", "script", "style", "math", "svg", "annotation"]);

function linked(text: string): ElementContent[] | null {
  const links = parseLinks(text);
  if (!links.length) return null;
  const out: ElementContent[] = [];
  let at = 0;
  for (const link of links) {
    if (link.start > at) out.push({ type: "text", value: text.slice(at, link.start) });
    out.push({
      type: "element",
      tagName: "a",
      properties: {
        dataNoteBoard: link.board ?? "",
        dataNoteId: link.id,
        dataNoteLabel: link.label ?? "",
        dataNoteOk: isWellFormed(link) ? "yes" : "no",
      },
      children: [{ type: "text", value: link.label ?? link.id }],
    });
    at = link.end;
  }
  if (at < text.length) out.push({ type: "text", value: text.slice(at) });
  return out;
}

function walk(node: Root | Element): void {
  if (node.type === "element" && NOT_LINKED.has(node.tagName)) return;
  const children: RootContent[] = [];
  for (const child of node.children) {
    if (child.type === "text" && child.value.includes("[["))
      children.push(...(linked(child.value) ?? [child]));
    else {
      if (child.type === "element") walk(child);
      children.push(child);
    }
  }
  node.children = children as typeof node.children;
}

export const noteLinks = () => (tree: Root) => walk(tree);

export interface LinkLook {
  text: string;
  broken: boolean;
  tip: string;
  elsewhere: boolean;
}

export interface LinkTarget {
  board: string | null;
  id: string;
  label: string | null;
  wellFormed: boolean;
}

export function describeLink(
  { board, id, label, wellFormed }: LinkTarget,
  sameBoard: boolean,
  local: string,
  remote: RemoteTitle,
  boardName: string,
): LinkLook {
  if (!wellFormed)
    return {
      text: label ?? id,
      broken: true,
      tip: `“${board ? `${board}#` : ""}${id}” is not a note id`,
      elsewhere: !sameBoard,
    };
  if (sameBoard) {
    if (local === MISSING)
      return {
        text: label ?? id,
        broken: true,
        tip: `There is no note “${id}” on this board`,
        elsewhere: false,
      };
    if (local === DELETED)
      return { text: label ?? id, broken: true, tip: `This note was deleted`, elsewhere: false };
    return { text: label ?? local, broken: false, tip: label ? local : "", elsewhere: false };
  }
  if (remote === "missing")
    return {
      text: label ?? id,
      broken: true,
      tip: `There is no note “${id}” on ${boardName}`,
      elsewhere: true,
    };
  const title = remote === "loading" ? id : remote.title;
  return {
    text: label ?? title,
    broken: false,
    tip: `${label ? `${title} · ` : ""}on ${boardName}`,
    elsewhere: true,
  };
}

const MISSING = "\u0000missing";
const DELETED = "\u0000deleted";

export function localLabel(state: AppState, id: string): string {
  const card = state.board?.cards[id];
  return !card ? MISSING : card.deleted ? DELETED : cardLabel(card);
}

export const boardNameOf = (state: AppState, board: string): string =>
  state.boards.find((other) => other.id === board)?.name ?? board;

function useLinkLook(
  board: string | null,
  id: string,
  label: string | null,
  wellFormed: boolean,
): LinkLook {
  const here = useApp((state) => state.boardId);
  const sameBoard = !board || board === here;
  const local = useApp((state) => (sameBoard ? localLabel(state, id) : ""));
  const remote = useNoteTitle(sameBoard || !wellFormed ? null : board, id);
  const boardName = useApp((state) => (sameBoard || !board ? "" : boardNameOf(state, board)));
  return describeLink({ board, id, label, wellFormed }, sameBoard, local, remote, boardName);
}

export function NoteLink({ node }: { node?: Element | undefined }) {
  const props = node?.properties ?? {};
  const board = String(props.dataNoteBoard ?? "") || null;
  const id = String(props.dataNoteId ?? "");
  const label = String(props.dataNoteLabel ?? "") || null;
  const look = useLinkLook(board, id, label, props.dataNoteOk === "yes");
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    void followLink(board, id);
  };
  return (
    <a
      className={`note-link${look.broken ? " broken" : ""}${look.elsewhere ? " elsewhere" : ""}`}
      data-note-board={board ?? ""}
      data-note-id={id}
      title={look.tip || undefined}
      role="link"
      tabIndex={0}
      draggable={false}
      onKeyDown={onKeyDown}
    >
      {look.text}
    </a>
  );
}
