import type { LucideProps } from "lucide-react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  Code,
  Copy,
  EyeOff,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Image,
  ImagePlus,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Pencil,
  Pilcrow,
  Plus,
  Search,
  Sigma,
  SquareCode,
  Strikethrough,
  Table,
  TextQuote,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { ComponentType } from "react";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

function svg(icon: ComponentType<LucideProps>, size = 16): string {
  const box = document.createElement("div");
  const root = createRoot(box);
  flushSync(() =>
    root.render(createElement(icon, { size, strokeWidth: 1.8, "aria-hidden": true })),
  );
  const text = box.innerHTML;
  root.unmount();
  return text;
}

export const bold = svg(Bold);
export const italic = svg(Italic);
export const strike = svg(Strikethrough);
export const code = svg(Code);
export const link = svg(Link);
export const maths = svg(Sigma);
export const text = svg(Pilcrow);
export const h1 = svg(Heading1);
export const h2 = svg(Heading2);
export const h3 = svg(Heading3);
export const h4 = svg(Heading4);
export const h5 = svg(Heading5);
export const h6 = svg(Heading6);
export const quote = svg(TextQuote);
export const divider = svg(Minus);
export const bullets = svg(List);
export const numbers = svg(ListOrdered);
export const tasks = svg(ListTodo);
export const image = svg(Image);
export const imageAdd = svg(ImagePlus, 18);
export const codeBlock = svg(SquareCode);
export const table = svg(Table);
export const plus = svg(Plus);
export const grip = svg(GripVertical);
export const chevronDown = svg(ChevronDown, 14);
export const search = svg(Search, 14);
export const clear = svg(X, 14);
export const edit = svg(Pencil, 14);
export const hide = svg(EyeOff, 14);
export const copy = svg(Copy, 14);
export const remove = svg(Trash2, 14);
export const confirm = svg(Check, 14);
export const caption = svg(Type, 14);
export const alignLeft = svg(AlignLeft, 14);
export const alignCenter = svg(AlignCenter, 14);
export const alignRight = svg(AlignRight, 14);

export const bullet =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="2.4" style="fill: currentColor"/></svg>';
export const unchecked =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5" style="fill: none; stroke: var(--dim); stroke-width: 1.2"/></svg>';
export const checked =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="3" style="fill: var(--accent)"/><path d="M5 8.4l2 2 4-4.6" style="fill: none; stroke: #000; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round"/></svg>';
