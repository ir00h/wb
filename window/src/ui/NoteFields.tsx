import type { FocusEvent, KeyboardEvent, ReactNode, Ref, RefObject } from "react";
import { lazy, Suspense, useEffect, useImperativeHandle, useRef, useState } from "react";
import { setEditing, updateCard } from "../state/actions";
import { onSessionEnd } from "../state/noteSession";
import { useApp } from "../state/store";
import { AutoTextarea } from "./AutoTextarea";
import { Markdown } from "./Markdown";
import { applyEdit, markdownKeys } from "./markdownKeys";
import type { NoteBodyHandle } from "./noteBody";

const RichNote = lazy(() => import("./editor/RichNote"));

export type NoteFieldsVariant = "card" | "panel" | "full";

export interface NoteFieldsProps {
  id: string;
  variant: NoteFieldsVariant;
  readOnly?: boolean | undefined;
  shown?: { title: string; body: string } | undefined;
  source?: boolean | undefined;
  between?: ReactNode;
  onLeave?: (() => void) | undefined;
}

export function NoteFields({
  id,
  variant,
  readOnly,
  shown,
  source,
  between,
  onLeave,
}: NoteFieldsProps) {
  const note = useApp((state) => state.board?.cards[id]);
  const title = useRef<HTMLTextAreaElement>(null);
  const body = useRef<NoteBodyHandle>(null);
  const session = useSession(
    id,
    variant === "card" ? () => useApp.getState().editing === id && setEditing(null) : undefined,
  );
  const [fresh] = useState(() => !readOnly && !!note && !note.title && !note.body);
  if (!note) return null;
  const card = variant === "card";
  const titleClass = card ? "card-title" : "note-title";

  if (readOnly) {
    const text = shown ?? note;
    return (
      <div className={`note-fields read-only ${variant}`}>
        {text.title && <div className={titleClass}>{text.title}</div>}
        {between}
        {text.body && (
          <Markdown
            className={card ? "card-body" : "live"}
            text={text.body}
            card={shown ? undefined : id}
          />
        )}
      </div>
    );
  }

  const untitled = !note.title;
  const toTitle = () => focusEnd(title.current);
  return (
    <div
      ref={session.ref}
      className={`note-fields ${variant}${fresh ? " fresh" : ""}${card ? " card-fields" : ""}`}
      data-editor={id}
      data-no-drag={card || undefined}
      onFocus={session.onFocus}
      onBlur={session.onBlur}
      onKeyDown={card ? (event) => event.key === "Escape" && setEditing(null) : undefined}
    >
      <NoteTitle
        key={variant}
        ref={title}
        body={body}
        className={titleClass}
        value={note.title}
        autoFocus={card && !untitled}
        autoSelect={card}
        onChange={(text) => updateCard(id, { title: text })}
      />
      {between}
      {source ? (
        <PlainBody ref={body} id={id} text={note.body} leaveStart={toTitle} />
      ) : (
        <Suspense
          fallback={<Markdown className={card ? "card-body" : "live"} text={note.body} card={id} />}
        >
          <RichNote
            ref={body}
            id={id}
            className={card ? "card-editor" : "live"}
            compact={card}
            {...(card ? { autoFocus: untitled } : {})}
            {...(card ? { onLeave: () => setEditing(null) } : onLeave ? { onLeave } : {})}
            onLeaveStart={toTitle}
          />
        </Suspense>
      )}
    </div>
  );
}

function useSession(id: string, ended?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const end = useRef(ended);
  end.current = ended;
  const finish = (noteId: string) => {
    if (!active.current) return;
    active.current = false;
    onSessionEnd(noteId);
    end.current?.();
  };
  useEffect(() => {
    const node = ref.current;
    return () => void (!node?.isConnected && finish(id));
  });
  const inside = (node: Element | null) =>
    !!node && (!!ref.current?.contains(node) || !!node.closest(".editor-menu"));
  return {
    ref,
    onFocus: () => {
      active.current = true;
    },
    onBlur: (event: FocusEvent) => {
      const next = event.relatedTarget as Element | null;
      if (inside(next)) return;
      if (!next)
        return void requestAnimationFrame(() => !inside(document.activeElement) && finish(id));
      finish(id);
    },
  };
}

const composing = (event: KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

export function focusEnd(field: HTMLTextAreaElement | null): void {
  if (!field) return;
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
}

export function NoteTitle({
  value,
  onChange,
  body,
  ref,
  className,
  autoFocus,
  autoSelect,
}: {
  value: string;
  onChange: (title: string) => void;
  body: RefObject<NoteBodyHandle | null>;
  ref?: Ref<HTMLTextAreaElement> | undefined;
  className: string;
  autoFocus?: boolean | undefined;
  autoSelect?: boolean | undefined;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing(event) || event.altKey || event.metaKey || event.ctrlKey) return;
    const field = event.currentTarget;
    const { selectionStart: from, selectionEnd: to } = field;
    if (event.key === "Enter") {
      event.preventDefault();
      const after = field.value.slice(to).trim();
      if (after || from !== to) onChange(field.value.slice(0, from).trimEnd());
      body.current?.focusStart(after || undefined);
    } else if (
      event.key === "ArrowDown" &&
      !event.shiftKey &&
      from === to &&
      to === field.value.length
    ) {
      event.preventDefault();
      body.current?.focusStart();
    }
  };
  return (
    <AutoTextarea
      ref={ref}
      className={className}
      value={value}
      placeholder="Title"
      autoFocus={autoFocus}
      autoSelect={autoSelect}
      onKeyDown={onKeyDown}
      onChange={(event) => onChange(event.target.value.replace(/\n/g, " "))}
    />
  );
}

export function usePlainBody(
  ref: Ref<NoteBodyHandle>,
  leaveStart: () => void,
  keys: (event: KeyboardEvent<HTMLTextAreaElement>) => void,
) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    focusStart(words) {
      const node = field.current;
      if (!node) return;
      node.focus();
      if (words)
        applyEdit(node, {
          from: 0,
          to: 0,
          insert: node.value ? `${words}\n\n` : words,
          select: [0, 0],
        });
      else node.setSelectionRange(0, 0);
    },
  }));
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart, selectionEnd } = event.currentTarget;
    if (
      (event.key === "ArrowUp" || event.key === "Backspace") &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !composing(event) &&
      selectionStart === 0 &&
      selectionEnd === 0
    ) {
      event.preventDefault();
      return leaveStart();
    }
    keys(event);
  };
  return { ref: field, onKeyDown };
}

function PlainBody({
  id,
  text,
  leaveStart,
  ref,
}: {
  id: string;
  text: string;
  leaveStart: () => void;
  ref: Ref<NoteBodyHandle>;
}) {
  const plain = usePlainBody(ref, leaveStart, markdownKeys.onKeyDown);
  return (
    <textarea
      className="note-body"
      data-start={0}
      value={text}
      placeholder="Write here…"
      {...markdownKeys}
      {...plain}
      onChange={(event) => updateCard(id, { body: event.target.value })}
    />
  );
}
