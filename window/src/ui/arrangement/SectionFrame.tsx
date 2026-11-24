import type { CSSProperties } from "react";
import { isLanding } from "../../domain/interaction";
import type { FramePlacement } from "../../domain/layout";
import { useWindow } from "../../state/store";

const MAX_DEPTH = 4;
const UNCOLOURED_HUE = 210;
const TITLE_FLOOR_PX = 15;
const TITLE_SHARE_OF_WIDTH = 1 / 9;

export function SectionFrame({ frame }: { frame: FramePlacement }) {
  const { section, rect, depth } = frame;
  const lit = useWindow((state) => isLanding(state.input.interaction, section.id));
  const style: CSSProperties = {
    left: rect.x,
    top: rect.y,
    width: rect.width,
    height: rect.height,
    zIndex: depth,
    ["--depth" as string]: Math.min(depth, MAX_DEPTH),
    ["--hue" as string]: section.hue ?? UNCOLOURED_HUE,
    ["--title-limit" as string]: `${Math.max(TITLE_FLOOR_PX, rect.width * TITLE_SHARE_OF_WIDTH)}px`,
  };
  return (
    <div
      className={["section", depth > 0 ? "nested" : "", lit ? "drop-target" : ""]
        .filter((name) => name !== "")
        .join(" ")}
      data-section-body={section.id}
      style={style}
    >
      <div className="section-header" data-section={section.id}>
        <h2 className="section-title">{section.name}</h2>
        {section.note !== "" && <p className="section-note">{section.note}</p>}
      </div>
    </div>
  );
}
