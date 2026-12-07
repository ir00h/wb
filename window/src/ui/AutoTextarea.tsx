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
  useImperativeHandle(outer, () => ref.current as HTMLTextAreaElement);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    if (rest.autoFocus) {
      ref.current?.focus();
      if (autoSelect) ref.current?.select();
      else ref.current?.setSelectionRange(value.length, value.length);
    }
  }, [value.length, rest.autoFocus, autoSelect]);

  return <textarea ref={ref} rows={1} value={value} {...rest} />;
}
