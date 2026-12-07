import { Ellipsis, Settings2, Wand2 } from "lucide-react";
import { memo, useState } from "react";
import { sectionPath } from "../domain/geometry";
import { open, tidy, updateSection } from "../state/actions";
import { useApp } from "../state/store";
import { showCanvasMenu } from "./canvasMenuState";

const EDGES = ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const;

export const SectionFrame = memo(function SectionFrame({
  id,
  depth,
}: {
  id: string;
  depth: number;
}) {
  const section = useApp((state) => state.board?.sections[id]);
  const nesting = useApp((state) =>
    state.board?.sections[id] ? Math.min(4, sectionPath(state.board?.sections, id).length - 1) : 0,
  );
  const [renaming, setRenaming] = useState(false);
  if (!section) return null;

  return (
    <div
      className={nesting > 0 ? "section nested" : "section"}
      data-section-body={id}
      style={{
        left: section.x,
        top: section.y,
        width: section.w,
        height: section.h,
        zIndex: depth,
        ["--depth" as string]: nesting,
        ["--hue" as string]: section.hue,
        ["--title-limit" as string]: `${Math.max(15, section.w / 9)}px`,
      }}
    >
      <div className="section-header" data-section={id}>
        {renaming ? (
          <input
            className="section-title"
            data-no-drag
            defaultValue={section.name}
            onFocus={(event) => event.target.select()}
            onBlur={(event) => {
              updateSection(id, { name: event.target.value.trim() || section.name });
              setRenaming(false);
            }}
            onKeyDown={(event) =>
              (event.key === "Enter" || event.key === "Escape") && event.currentTarget.blur()
            }
          />
        ) : (
          <h2 className="section-title" onDoubleClick={() => setRenaming(true)}>
            {section.name}
          </h2>
        )}
        {section.note && (
          <p className="section-note" title={section.note}>
            {section.note}
          </p>
        )}
        <div
          className="section-actions"
          data-no-drag
          role="toolbar"
          aria-label={`Section ${section.name}`}
        >
          <button
            type="button"
            className="section-colour"
            data-tip="Colour"
            aria-label="Colour of this section"
            onClick={(event) => {
              const { left, bottom } = event.currentTarget.getBoundingClientRect();
              showCanvasMenu(
                { x: left, y: bottom },
                { type: "section", id, colour: true },
                event.currentTarget,
                event.detail === 0,
              );
            }}
          >
            <i aria-hidden />
          </button>
          <button
            type="button"
            data-tip="Settings"
            aria-label="Settings of this section"
            onClick={() => open({ type: "section", id })}
          >
            <Settings2 size={13} />
          </button>
          <button
            type="button"
            data-tip="Tidy the cards into columns"
            aria-label="Tidy the cards"
            onClick={() => tidy(id)}
          >
            <Wand2 size={13} />
          </button>
          <button
            type="button"
            data-tip="More"
            aria-label="More for this section"
            onClick={(event) => {
              const { left, bottom } = event.currentTarget.getBoundingClientRect();
              showCanvasMenu(
                { x: left, y: bottom },
                { type: "section", id },
                event.currentTarget,
                event.detail === 0,
              );
            }}
          >
            <Ellipsis size={13} />
          </button>
        </div>
      </div>
      {EDGES.map((edge) => (
        <div
          key={edge}
          className={`section-edge edge-${edge}`}
          data-resize={edge}
          data-resize-section={id}
        />
      ))}
    </div>
  );
});
