import type { Ref, TextareaHTMLAttributes } from "react";
import { useImperativeHandle, useLayoutEffect, useRef } from "react";

export function AutoTextarea({
  value,
  autoSelect,
  ref: outer,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  value: string;
  autoSelect?: boolean | undefined;
  ref?: Ref<HTMLTextAreaElement> | undefined;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const opening = useRef({ focus: rest.autoFocus, select: autoSelect, end: value.length });
  useImperativeHandle(outer, () => ref.current as HTMLTextAreaElement);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  });

  useLayoutEffect(() => {
    const { focus, select, end } = opening.current;
    if (!focus) return;
    ref.current?.focus();
    if (select) ref.current?.select();
    else ref.current?.setSelectionRange(end, end);
  }, []);

  return <textarea ref={ref} rows={1} value={value} {...rest} />;
}
