import { Selection, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { MouseEvent, Ref } from "react";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { updateCard } from "../../state/actions";
import { useApp } from "../../state/store";
import { addEditorView } from "../editorViews";
import type { NoteBodyHandle } from "../noteBody";
import type { NoteEditor } from "./editor";
import { createNoteEditor } from "./editor";
import type { OfferKeys } from "./links";
import { LinkOffer } from "./links";
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/block-edit.css";
import "@milkdown/crepe/theme/common/code-mirror.css";
import "@milkdown/crepe/theme/common/cursor.css";
import "@milkdown/crepe/theme/common/image-block.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/placeholder.css";
import "@milkdown/crepe/theme/common/toolbar.css";
import "@milkdown/crepe/theme/common/table.css";
import "../styles/editor.css";

export interface RichNoteProps {
  id: string;
  compact?: boolean;
  onLeave?: () => void;
  onLeaveStart?: () => void;
  ref?: Ref<NoteBodyHandle>;
  autoFocus?: boolean;
  className?: string;
}

function focusStart(view: EditorView, words?: string) {
  const { doc, schema } = view.state;
  const tr = view.state.tr;
  const paragraph = schema.nodes.paragraph;
  if (words && paragraph) {
    const first = doc.firstChild;
    if (first && first.type === paragraph && first.content.size === 0) tr.insertText(words, 1);
    else tr.insert(0, paragraph.create(null, schema.text(words)));
  }
  view.focus();
  view.dispatch(tr.setSelection(Selection.atStart(tr.doc)).scrollIntoView());
}

export default function RichNote({
  id,
  compact = false,
  onLeave,
  onLeaveStart,
  autoFocus,
  className = "",
  ref,
}: RichNoteProps) {
  const body = useApp((state) => state.board?.cards[id]?.body ?? "");
  const mount = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<NoteEditor | null>(null);
  const [, redraw] = useState(0);
  const offerKeys = useRef<OfferKeys>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const leaveStart = useRef(onLeaveStart);
  leaveStart.current = onLeaveStart;
  const pending = useRef<{ words?: string } | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      focusStart(words) {
        if (editor && !editor.view.isDestroyed) focusStart(editor.view, words);
        else pending.current = words === undefined ? {} : { words };
      },
    }),
    [editor],
  );

  useLayoutEffect(() => {
    let made: NoteEditor | null = null;
    let gone = false;
    const place = document.createElement("div");
    place.className = "rich-place";
    mount.current?.append(place);
    void createNoteEditor(
      place,
      useApp.getState().board?.cards[id]?.body ?? "",
      {
        write: (text) => updateCard(id, { body: text }),
        changed: () => redraw((tick) => tick + 1),
        focused: () => redraw((tick) => tick + 1),
        offerKey: (event) => !!offerKeys.current?.(event),
        left: () => leave.current?.(),
        leaveStart: () => {
          if (!leaveStart.current) return false;
          leaveStart.current();
          return true;
        },
      },
      compact,
    ).then((created) => {
      if (gone) return created.destroy();
      made = created;
      setEditor(created);
      const { view } = created;
      addEditorView(view);
      if (pending.current) {
        focusStart(view, pending.current.words);
        pending.current = null;
      } else if (autoFocus ?? !view.state.doc.textContent.trim()) {
        view.focus();
        view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
      }
    });
    return () => {
      gone = true;
      made?.destroy();
      place.remove();
      setEditor(null);
    };
  }, [id, compact, autoFocus]);

  useEffect(() => editor?.follow(body), [body, editor]);

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const view = editor?.view;
    if (
      !view ||
      (event.target !== event.currentTarget &&
        event.target !== mount.current &&
        !(event.target as HTMLElement).classList?.contains("milkdown"))
    )
      return;
    const last = view.dom.lastElementChild?.getBoundingClientRect();
    if (last && event.clientY < last.bottom) return;
    event.preventDefault();
    const { doc, schema } = view.state;
    const tr = view.state.tr;
    const paragraph = schema.nodes.paragraph;
    const lastChild = doc.lastChild;
    if (paragraph && (!lastChild || lastChild.type !== paragraph || lastChild.content.size > 0))
      tr.insert(doc.content.size, paragraph.create());
    view.focus();
    view.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView());
  };

  return (
    <div
      className={`rich note-editor${compact ? " compact" : ""} ${className}`}
      onMouseDown={onMouseDown}
    >
      <div ref={mount} className="rich-mount" />
      {editor && (
        <LinkOffer view={editor.view} card={id} setKeys={(keys) => (offerKeys.current = keys)} />
      )}
    </div>
  );
}
