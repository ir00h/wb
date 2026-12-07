import type { EditorState } from "@milkdown/kit/prose/state";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { $view } from "@milkdown/kit/utils";
import { FileText } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import type { TypedLink } from "../../domain/editing";
import { completeLink, linkBeingTyped } from "../../domain/editing";
import { isWellFormed, linkChoices, parseLinks } from "../../domain/links";
import { useApp } from "../../state/store";
import { Keys, MenuHint, MenuLabel, useFloating } from "../menu";
import { NoteLink } from "../NoteLink";
import { followLink } from "../navigate";
import { noteLinkNode } from "./markdown";

function Chip({ raw }: { raw: string }) {
  const [link] = parseLinks(raw);
  if (!link) return <span className="raw-markdown">{raw}</span>;
  const properties = {
    dataNoteBoard: link.board ?? "",
    dataNoteId: link.id,
    dataNoteLabel: link.label ?? "",
    dataNoteOk: isWellFormed(link) ? "yes" : "no",
  };
  return <NoteLink node={{ type: "element", tagName: "a", properties, children: [] }} />;
}

export const noteLinkView = $view(
  noteLinkNode,
  (): NodeViewConstructor => (initial) => {
    let node = initial;
    const dom = document.createElement("span");
    dom.className = "note-link-atom";
    dom.dataset.noteLink = node.attrs.raw;
    dom.contentEditable = "false";
    const root: Root = createRoot(dom);
    root.render(<Chip raw={node.attrs.raw} />);
    const follow = (event: MouseEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const [link] = parseLinks(node.attrs.raw);
      if (link) void followLink(link.board, link.id);
    };
    dom.addEventListener("click", follow);
    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        if (next.attrs.raw !== node.attrs.raw) {
          dom.dataset.noteLink = next.attrs.raw;
          root.render(<Chip raw={next.attrs.raw} />);
        }
        node = next;
        return true;
      },
      stopEvent: (event) => event.type === "mousedown" || event.type === "click",
      ignoreMutation: () => true,
      destroy() {
        dom.removeEventListener("click", follow);
        queueMicrotask(() => root.unmount());
      },
    };
  },
);

export type OfferKeys = ((event: KeyboardEvent) => boolean) | null;

function wordsBefore(state: EditorState): { before: string; after: string; start: number } | null {
  const { selection } = state;
  if (!selection.empty || !(selection instanceof TextSelection)) return null;
  const { $from } = selection;
  if (
    !$from.parent.isTextblock ||
    $from.parent.type.spec.code ||
    $from.marks().some((mark) => mark.type.name === "inlineCode")
  )
    return null;
  return {
    before: $from.parent.textBetween(0, $from.parentOffset, undefined, "￼"),
    after: $from.parent.textBetween($from.parentOffset, $from.parent.content.size, undefined, "￼"),
    start: $from.start(),
  };
}

export function typedLink(
  state: EditorState,
): { typed: TypedLink; words: { before: string; after: string; start: number } } | null {
  const words = wordsBefore(state);
  const typed = words && linkBeingTyped(words.before, words.before.length);
  return words && typed ? { typed, words } : null;
}

export function LinkOffer({
  view,
  card,
  setKeys,
}: {
  view: EditorView;
  card: string;
  setKeys: (keys: OfferKeys) => void;
}) {
  const offer = typedLink(view.state);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const cards = useApp((state) => state.board?.cards ?? null);
  const query = offer?.typed.query ?? "";
  const choices = useMemo(
    () => (cards && offer ? linkChoices(cards, query, card) : []),
    [cards, query, card, offer],
  );
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), []);
  const at = offer ? offer.words.start + offer.typed.start : -1;
  const shown = offer && choices.length > 0 && dismissed !== at;
  useEffect(() => {
    if (!offer) setDismissed(null);
  }, [offer]);

  const choose = (id: string) => {
    if (!offer) return;
    const { typed, words } = offer;
    const edit = completeLink(words.before + words.after, typed, words.before.length, id);
    const { state } = view;
    const link = state.schema.nodes.note_link;
    if (!link) return;
    const from = words.start + edit.from;
    const tr = state.tr.replaceWith(from, words.start + edit.to, link.create({ raw: edit.insert }));
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)));
    view.focus();
  };

  useLayoutEffect(() => {
    if (!shown) {
      setKeys(null);
      return;
    }
    setKeys((event) => {
      if (event.isComposing) return false;
      if (event.key === "Escape") setDismissed(at);
      else if (event.key === "ArrowDown" || event.key === "ArrowUp")
        setActive((active + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
      else if (event.key === "Enter" || event.key === "Tab") {
        const picked = choices[Math.min(active, choices.length - 1)];
        if (picked) choose(picked.id);
      } else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    });
    return () => setKeys(null);
  });

  useEffect(() => {
    if (shown)
      document.getElementById(`link-choice-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, shown]);

  if (!shown) return null;
  const caret = view.coordsAtPos(Math.min(at, view.state.doc.content.size));
  return (
    <Floating
      at={{ left: caret.left - 10, right: caret.right, top: caret.top, bottom: caret.bottom }}
    >
      <MenuLabel>Link to a note</MenuLabel>
      <div role="listbox" aria-label="Notes">
        {choices.map((choice, index) => (
          <button
            key={choice.id}
            type="button"
            id={`link-choice-${index}`}
            className={`menu-item${index === active ? " active" : ""}`}
            role="option"
            aria-selected={index === active}
            tabIndex={-1}
            onPointerMove={() => index !== active && setActive(index)}
            onClick={() => choose(choice.id)}
          >
            <span className="menu-icon">
              <FileText size={14} />
            </span>
            <span className="menu-words">
              <span className="menu-label">{choice.label}</span>
            </span>
            <code className="menu-hint-code">{choice.id}</code>
          </button>
        ))}
      </div>
      <MenuHint>
        <Keys keys="↑ ↓" /> choose · <Keys keys="Enter" /> link · <Keys keys="Esc" /> put away
      </MenuHint>
    </Floating>
  );
}

function Floating({
  at,
  children,
}: {
  at: { left: number; right: number; top: number; bottom: number };
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const placed = useFloating(box, at, "below", "start", 6);
  return createPortal(
    <div
      ref={box}
      className="popover editor-menu link-suggest"
      style={placed}
      aria-label="Link to a note"
      onMouseDown={(event) => event.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}
