import { Ban, Check } from "lucide-react";
import type { KeyboardEvent } from "react";
import { HUES } from "../domain/sections";

export function hueName(hue: number): string {
  const names: [number, string][] = [
    [15, "Red"],
    [45, "Orange"],
    [75, "Yellow"],
    [120, "Lime"],
    [155, "Green"],
    [185, "Teal"],
    [225, "Blue"],
    [265, "Indigo"],
    [300, "Violet"],
    [345, "Pink"],
  ];
  return names.find(([upTo]) => hue < upTo)?.[1] ?? "Red";
}

function onArrows(event: KeyboardEvent<HTMLDivElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const swatches = [...event.currentTarget.querySelectorAll<HTMLElement>("button")];
  const at = swatches.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  event.stopPropagation();
  swatches[(at + step + swatches.length) % swatches.length]?.focus();
}

export function HuePicker({
  value,
  onPick,
  grey = false,
  onClear,
  label = "Colour",
}: {
  value?: number | null | undefined;
  onPick: (hue: number | undefined) => void;
  grey?: boolean | undefined;
  onClear?: (() => void) | undefined;
  label?: string | undefined;
}) {
  const inUse =
    (typeof value === "number" && HUES.includes(value)) ||
    (grey && value === null) ||
    (!!onClear && value === undefined);
  const swatch = (current: boolean, first = false) => ({
    role: "radio" as const,
    "aria-checked": current,
    tabIndex: current || (first && !inUse) ? 0 : -1,
  });
  return (
    <div className="hues" role="radiogroup" aria-label={label} data-no-drag onKeyDown={onArrows}>
      {[...HUES]
        .sort((a, b) => a - b)
        .map((hue, index) => (
          <button
            key={hue}
            type="button"
            className={`hue${value === hue ? " current" : ""}`}
            style={{ ["--hue" as string]: hue }}
            data-hue={hue}
            data-tip={hueName(hue)}
            aria-label={hueName(hue)}
            {...swatch(value === hue, index === 0)}
            onClick={() => onPick(hue)}
          >
            {value === hue && <Check size={11} strokeWidth={3} />}
          </button>
        ))}
      {grey && (
        <button
          type="button"
          className={`hue grey${value === null ? " current" : ""}`}
          data-tip="Grey: the plain card look"
          aria-label="Grey"
          {...swatch(value === null)}
          onClick={() => onPick(undefined)}
        >
          {value === null && <Check size={11} strokeWidth={3} />}
        </button>
      )}
      {onClear && (
        <button
          type="button"
          className={`hue none hue-clear${value === undefined ? " current" : ""}`}
          data-tip="No colour"
          aria-label="No colour"
          {...swatch(value === undefined)}
          onClick={onClear}
        >
          <Ban size={11} strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}
