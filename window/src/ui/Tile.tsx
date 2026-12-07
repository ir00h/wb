import type { ReactNode } from "react";
import { hueStyle } from "./colour";

export function Tile({
  hue,
  letters,
  icon,
  dashed = false,
  className = "",
}: {
  hue?: number | undefined;
  letters?: string | undefined;
  icon?: ReactNode;
  dashed?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`tile${hue === undefined ? " plain" : ""}${dashed ? " dashed" : ""}${className ? ` ${className}` : ""}`}
      style={hue === undefined ? undefined : hueStyle(hue)}
      aria-hidden
    >
      {icon ?? letters}
    </span>
  );
}
