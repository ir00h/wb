import { hueStyle } from "./colour";

export function HueDot({
  hue,
  size = 8,
  halo = false,
  empty = "ring",
}: {
  hue: number | undefined;
  size?: number;
  halo?: boolean;
  empty?: "ring" | "accent";
}) {
  const look = hue === undefined ? (empty === "accent" ? " accent" : " none") : halo ? " halo" : "";
  return (
    <i
      className={`hue-dot${look}`}
      style={{ ...(hue === undefined ? {} : hueStyle(hue)), ["--dot-size" as string]: `${size}px` }}
      aria-hidden
    />
  );
}
