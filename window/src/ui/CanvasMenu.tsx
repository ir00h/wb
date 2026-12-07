import {
  Copy,
  ExternalLink,
  Layers,
  LayoutGrid,
  Maximize,
  Maximize2,
  MoveRight,
  Pencil,
  ScanSearch,
  Settings2,
  SquareDashed,
  Trash2,
} from "lucide-react";
import { useCallback, useSyncExternalStore } from "react";
import { sectionOfCard } from "../domain/geometry";
import { colourOf, tagColour, tagColours } from "../domain/tags";
import { nextSectionOf } from "../domain/workflow";
import {
  colourTag,
  deleteCards,
  duplicateCards,
  moveToNextSection,
  open,
  openBoardCard,
  removeSection,
  select,
  setEditing,
  setFullScreen,
  tidy,
  toggleStack,
  unstackCards,
  updateSection,
  wrapInSection,
} from "../state/actions";
import { stackIndex } from "../state/stacks";
import { currentBoard, useApp } from "../state/store";
import { ADDABLES, addAt } from "./adding";
import { hideCanvasMenu, shownCanvasMenu, subscribeCanvasMenu } from "./canvasMenuState";
import { keysOf } from "./commands";
import { pointBox } from "./floating";
import { HuePicker } from "./HuePicker";
import { Menu, MenuHint, MenuItem, MenuLabel, MenuSeparator } from "./menu";
import { openPalette } from "./overlays";
import { fitAll, fitSelection, goTo } from "./viewport";

function Item({
  command,
  ...props
}: Omit<Parameters<typeof MenuItem>[0], "onSelect" | "keys"> & {
  command?: string;
  onSelect: () => void;
}) {
  return (
    <MenuItem
      {...props}
      {...(command ? { keys: keysOf(command) } : {})}
      onSelect={() => {
        hideCanvasMenu();
        props.onSelect();
      }}
    />
  );
}

function CanvasItems({ at }: { at: { x: number; y: number } }) {
  return (
    <>
      <MenuLabel>Add here</MenuLabel>
      {ADDABLES.map((thing) => (
        <Item
          key={thing.kind}
          icon={<thing.icon size={15} />}
          label={thing.name}
          command={thing.command}
          onSelect={() => addAt(thing.kind, at)}
        />
      ))}
      <MenuSeparator />
      <Item
        icon={<Maximize size={15} />}
        label="Fit everything"
        command="fit-all"
        onSelect={fitAll}
      />
    </>
  );
}

function TagColour({ id }: { id: string }) {
  const colours = useApp((state) => tagColours(state.config?.tags));
  const card = useApp((state) => state.board?.cards[id]);
  const tag = card && (colourOf(card, colours)?.tag ?? card.tags[0]);
  if (!tag)
    return (
      <MenuHint>
        A card takes its colour from its first coloured tag. Add a tag in the panel to colour it.
      </MenuHint>
    );
  const colour = tagColour(colours, tag);
  return (
    <>
      <MenuLabel>Colour of “{tag}”</MenuLabel>
      <HuePicker
        label={`Colour of ${tag}`}
        value={colour ? (colour.hue ?? null) : undefined}
        grey
        onPick={(hue) => colourTag(tag, hue === undefined ? {} : { hue })}
        onClear={() => colourTag(tag, null)}
      />
    </>
  );
}

function CardItems({ id }: { id: string }) {
  const selected = useApp((state) => state.selected);
  const kind = useApp((state) => state.board?.cards[id]?.kind);
  const next = useApp((state) => {
    const { board } = state;
    if (!board) return null;
    const section = nextSectionOf(state.config, board, sectionOfCard(board, id));
    return section ? board.sections[section]?.name : null;
  });
  const several = selected.length > 1;
  const stack = useApp((state) => {
    const found = state.board ? stackIndex(state.board).ofCard.get(id) : undefined;
    return found ? `${found.open ? "open" : "closed"}|${found.key}|${found.name}` : "";
  });
  const [openness, stackKey, stackName] = stack.split("|");
  return (
    <>
      {several && <MenuLabel>{selected.length} cards</MenuLabel>}
      {!several && (
        <Item
          icon={<ExternalLink size={15} />}
          label="Open on the right"
          onSelect={() => open({ type: "card", id })}
        />
      )}
      {!several && kind !== "board" && (
        <Item
          icon={<Maximize2 size={15} />}
          label="Open full screen"
          command="full-screen"
          onSelect={() => {
            open({ type: "card", id });
            setFullScreen(true);
          }}
        />
      )}
      {!several &&
        (kind === "board" ? (
          <Item
            icon={<Layers size={15} />}
            label="Open whiteboard"
            command="edit"
            onSelect={() => void openBoardCard(id)}
          />
        ) : (
          <Item
            icon={<Pencil size={15} />}
            label="Edit in place"
            command="edit"
            onSelect={() => setEditing(id)}
          />
        ))}
      {!several && <MenuSeparator />}
      {(next !== null || several) && (
        <Item
          icon={<MoveRight size={15} />}
          label={several ? "Move each to its next section" : `Move to ${next}`}
          command="move-next"
          onSelect={() => moveToNextSection(selected)}
        />
      )}
      {stack ? (
        <>
          <Item
            icon={<Layers size={15} />}
            label={openness === "open" ? `Close “${stackName}”` : `Open “${stackName}”`}
            command="toggle-stack"
            onSelect={() => stackKey !== undefined && toggleStack(stackKey)}
          />
          <Item
            icon={<Layers size={15} />}
            label="Rename the stack…"
            command="stack"
            onSelect={() => {
              select(selected.includes(id) ? selected : [id]);
              openPalette("stack");
            }}
          />
          <Item
            icon={<Layers size={15} />}
            label={several ? "Take them out of their stacks" : "Take out of the stack"}
            command="unstack"
            onSelect={() => unstackCards(selected.includes(id) ? selected : [id])}
          />
        </>
      ) : (
        <Item
          icon={<Layers size={15} />}
          label={several ? `Stack ${selected.length} cards…` : "Stack…"}
          command="stack"
          onSelect={() => {
            select(selected.includes(id) ? selected : [id]);
            openPalette("stack");
          }}
        />
      )}
      <Item
        icon={<Copy size={15} />}
        label={several ? `Duplicate ${selected.length} cards` : "Duplicate"}
        command="duplicate"
        onSelect={() => duplicateCards(selected)}
      />
      <Item
        icon={<SquareDashed size={15} />}
        label={several ? `Section around ${selected.length} cards` : "Section around it"}
        command="wrap-in-section"
        onSelect={() => wrapInSection(selected)}
      />
      <Item
        icon={<ScanSearch size={15} />}
        label="Zoom to selection"
        command="fit-selection"
        onSelect={fitSelection}
      />
      <MenuSeparator />
      <TagColour id={id} />
      <MenuSeparator />
      <Item
        icon={<Trash2 size={15} />}
        label={several ? `Delete ${selected.length} cards` : "Delete"}
        command="delete"
        danger
        onSelect={() => deleteCards(selected)}
      />
    </>
  );
}

function SectionItems({ id, colourOnly }: { id: string; colourOnly: boolean }) {
  const hue = useApp((state) => state.board?.sections[id]?.hue);
  const name = useApp((state) => state.board?.sections[id]?.name);
  if (hue === undefined) return null;
  const colours = (
    <>
      <MenuLabel>Colour of “{name}”</MenuLabel>
      <HuePicker
        label={`Colour of ${name}`}
        value={hue}
        onPick={(next) => next !== undefined && updateSection(id, { hue: next })}
      />
    </>
  );
  if (colourOnly) return colours;
  return (
    <>
      <MenuLabel>{name}</MenuLabel>
      <Item
        icon={<Settings2 size={15} />}
        label="Settings"
        description="Name, purpose, how it shows its notes"
        onSelect={() => open({ type: "section", id })}
      />
      <Item icon={<LayoutGrid size={15} />} label="Tidy cards" onSelect={() => tidy(id)} />
      <Item
        icon={<ScanSearch size={15} />}
        label="Zoom to section"
        onSelect={() => goTo({ type: "section", id })}
      />
      <MenuSeparator />
      {colours}
      <MenuSeparator />
      <Item
        icon={<Trash2 size={15} />}
        label="Remove section"
        description="Its cards stay where they are"
        danger
        onSelect={() => removeSection(id)}
      />
    </>
  );
}

export function CanvasMenu() {
  const current = useSyncExternalStore(subscribeCanvasMenu, shownCanvasMenu);
  const close = useCallback(hideCanvasMenu, []);
  if (!current) return null;
  const { target } = current;
  if (target.type === "card" && !currentBoard().cards[target.id]) return null;
  const width = target.type === "section" && target.colour ? "colour-only" : "";
  return (
    <Menu
      key={`${current.screen.x},${current.screen.y},${target.type}`}
      anchor={pointBox(current.screen.x, current.screen.y)}
      gap={current.from ? 6 : 2}
      onClose={close}
      returnTo={current.from}
      focus={current.keyboard ? "first" : "menu"}
      label={
        target.type === "canvas" ? "Add to the board" : target.type === "card" ? "Card" : "Section"
      }
      className={`canvas-menu ${width}`}
    >
      {target.type === "canvas" && <CanvasItems at={target.at} />}
      {target.type === "card" && <CardItems id={target.id} />}
      {target.type === "section" && <SectionItems id={target.id} colourOnly={!!target.colour} />}
    </Menu>
  );
}
