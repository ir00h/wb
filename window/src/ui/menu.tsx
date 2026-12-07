import type {
  CSSProperties,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  ReactNode,
  RefObject,
} from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Align, Box, Side } from "./floating";
import { keyCaps, place } from "./floating";
import { onOverlayOpen } from "./overlays";
import { useDismiss } from "./popover";

export function Keys({
  keys,
  strong = false,
  className = "",
}: {
  keys: string;
  strong?: boolean;
  className?: string;
}) {
  return (
    <kbd
      className={`keys${strong ? " strong" : ""}${className ? ` ${className}` : ""}`}
      aria-label={keys}
    >
      {keys
        .trim()
        .split(/\s+/)
        .map((chord) => (
          <span key={chord} className="chord" aria-hidden>
            {keyCaps(chord).map((cap) => (
              <span key={cap} className={`key${cap.length > 1 ? " word" : ""}`}>
                {cap}
              </span>
            ))}
          </span>
        ))}
    </kbd>
  );
}

export type Anchor = Box | RefObject<HTMLElement | null>;

const boxOf = (anchor: Anchor): Box | null =>
  "current" in anchor ? (anchor.current?.getBoundingClientRect() ?? null) : anchor;

export function useFloating(
  element: RefObject<HTMLElement | null>,
  anchor: Anchor,
  side: Side = "below",
  align: Align = "start",
  gap = 6,
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ left: 0, top: 0, opacity: 0 });
  const measure = useCallback(() => {
    const node = element.current;
    const at = boxOf(anchor);
    if (!node || !at) return;
    const { offsetWidth: w, offsetHeight: h } = node;
    const placed = place(
      { w, h },
      at,
      side,
      align,
      { w: window.innerWidth, h: window.innerHeight },
      gap,
    );
    const origin = { below: "top", above: "bottom", right: "left", left: "right" }[placed.side];
    const cross =
      align === "start"
        ? placed.side === "below" || placed.side === "above"
          ? "left"
          : "top"
        : align === "end"
          ? placed.side === "below" || placed.side === "above"
            ? "right"
            : "bottom"
          : "center";
    setStyle({
      left: Math.round(placed.left),
      top: Math.round(placed.top),
      transformOrigin: `${cross} ${origin}`,
    });
  }, [side, align, gap, element.current, anchor]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  return style;
}

const ITEMS =
  '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)';

function moveFocus(menu: HTMLElement, event: KeyboardEvent): boolean {
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  if (!items.length) return false;
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next = -1;
  if (event.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % items.length;
  else if (event.key === "ArrowUp")
    next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else if (
    event.key.length === 1 &&
    /\S/.test(event.key) &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  ) {
    const letter = event.key.toLowerCase();
    const order = [...items.slice(at + 1), ...items.slice(0, at + 1)];
    const found = order.find((item) =>
      (item.querySelector(".menu-label")?.textContent ?? item.textContent ?? "")
        .trim()
        .toLowerCase()
        .startsWith(letter),
    );
    if (!found) return true;
    next = items.indexOf(found);
  } else return false;
  items[next]?.focus();
  return true;
}

export function Menu({
  anchor,
  side = "below",
  align = "start",
  gap = 6,
  onClose,
  onEscape,
  inside = [],
  label,
  role = "menu",
  focus = "menu",
  returnTo,
  className = "",
  style,
  children,
}: {
  anchor: Anchor;
  side?: Side;
  align?: Align;
  gap?: number;
  onClose: () => void;
  onEscape?: () => boolean;
  inside?: RefObject<HTMLElement | null>[];
  label?: string;
  role?: "menu" | "dialog" | "listbox" | "toolbar";
  focus?: "first" | "menu" | "none";
  returnTo?: HTMLElement | null;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const placed = useFloating(box, anchor, side, align, gap);
  const before = useRef<Element | null>(document.activeElement);
  useDismiss(true, onClose, box, ...inside, ...(onEscape ? [{ onEscape }] : []));
  useEffect(() => onOverlayOpen(onClose), [onClose]);

  useEffect(() => {
    const menu = box.current;
    if (!menu) return;
    if (focus === "first") menu.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
    else if (focus === "menu") menu.focus({ preventScroll: true });
    const back =
      returnTo ??
      (before.current instanceof HTMLElement && before.current !== document.body
        ? before.current
        : null);
    return () => {
      window.setTimeout(() => {
        const active = document.activeElement;
        if (!menu.isConnected && back?.isConnected && (!active || active === document.body))
          back.focus({ preventScroll: true });
      }, 0);
    };
  }, [focus, returnTo]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      role !== "menu" ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    if (moveFocus(event.currentTarget, event)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === "Tab") {
      onClose();
    }
  };

  return createPortal(
    <div
      ref={box}
      className={`popover ${className}`}
      role={role}
      aria-label={label}
      tabIndex={-1}
      style={{ ...placed, ...style }}
      onKeyDown={onKeyDown}
      onPointerMove={(event: PointerEvent<HTMLDivElement>) => {
        if (role !== "menu" || focus === "none") return;
        const item = (event.target as HTMLElement).closest<HTMLElement>(ITEMS);
        if (item && document.activeElement !== item) item.focus({ preventScroll: true });
      }}
      onContextMenu={(event: MouseEvent<HTMLDivElement>) => event.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  label,
  description,
  keys,
  trailing,
  onSelect,
  danger = false,
  disabled = false,
  checked,
  className = "",
  title,
}: {
  icon?: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  keys?: string;
  trailing?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      className={`menu-item${danger ? " danger" : ""}${description ? " two-lines" : ""}${className ? ` ${className}` : ""}`}
      {...(checked === undefined
        ? { role: "menuitem" }
        : { role: "menuitemcheckbox", "aria-checked": checked })}
      disabled={disabled}
      title={title}
      tabIndex={-1}
      onClick={onSelect}
    >
      {icon !== undefined && <span className="menu-icon">{icon}</span>}
      <span className="menu-words">
        <span className="menu-label">{label}</span>
        {description && <span className="menu-desc">{description}</span>}
      </span>
      {trailing}
      {keys && <Keys keys={keys} />}
    </button>
  );
}

export function MenuLabel({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <div className="menu-group-label" id={id} role="presentation">
      {children}
    </div>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />;
}

export function MenuHint({ children }: { children: ReactNode }) {
  return <p className="menu-hint">{children}</p>;
}
