import {
  Archive,
  Columns3,
  Grid2x2,
  Hand,
  Inbox,
  LayoutGrid,
  List,
  Maximize2,
  Rows2,
  Rows3,
  Trash2,
  Wand2,
} from "lucide-react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { intentOf } from "../domain/config";
import { parentSection, sectionPath } from "../domain/geometry";
import type { Arrange, CardOrder, Order, View } from "../domain/intent";
import { nextSectionOf } from "../domain/workflow";
import {
  removeSection,
  setNextSection,
  setSectionLayout,
  setSectionRole,
  tidy,
  updateSection,
} from "../state/actions";
import { sectionsOfCards } from "../state/sectionOf";
import { useApp } from "../state/store";
import { AutoTextarea } from "./AutoTextarea";
import { HuePicker } from "./HuePicker";

const VIEWS: { value: View; label: string; hint: string; icon: ReactNode }[] = [
  {
    value: "cards",
    label: "Cards",
    hint: "Whole cards with their text",
    icon: <LayoutGrid size={15} />,
  },
  {
    value: "compact",
    label: "Compact",
    hint: "Title, tags and the first lines",
    icon: <Rows3 size={15} />,
  },
  { value: "list", label: "List", hint: "One line per note", icon: <List size={15} /> },
];

const SORTS: { value: CardOrder; label: string }[] = [
  { value: "manual", label: "As placed" },
  { value: "title", label: "Title A–Z" },
  { value: "title-desc", label: "Title Z–A" },
  { value: "tag", label: "Tag" },
  { value: "date", label: "Oldest first" },
  { value: "date-desc", label: "Newest first" },
];

const ARRANGES: { value: Arrange; label: string; hint: string; icon: ReactNode }[] = [
  {
    value: "free",
    label: "Free",
    hint: "Sections stay where you put them",
    icon: <Hand size={15} />,
  },
  { value: "row", label: "Row", hint: "Side by side, left to right", icon: <Columns3 size={15} /> },
  {
    value: "column",
    label: "Column",
    hint: "Under each other, top to bottom",
    icon: <Rows2 size={15} />,
  },
  {
    value: "grid",
    label: "Grid",
    hint: "In rows of a set number of sections",
    icon: <Grid2x2 size={15} />,
  },
];

const GRID_COLUMNS: { value: number; label: string }[] = [2, 3, 4, 5, 6].map((value) => ({
  value,
  label: String(value),
}));

const SECTION_ORDERS: { value: Order; label: string; hint: string }[] = [
  { value: "manual", label: "As placed", hint: "Drag a section to another place to reorder" },
  { value: "name", label: "Name", hint: "By name, numbers in counting order" },
  { value: "listed", label: "As listed", hint: "In the order of the outline" },
];

const COLUMNS: { value: number | null; label: string }[] = [
  { value: null, label: "Auto" },
  ...[1, 2, 3, 4].map((value) => ({ value, label: String(value) })),
];

function Choice<T>({
  options,
  value,
  onPick,
  label,
}: {
  options: { value: T; label: string; hint?: string; icon?: ReactNode }[];
  value: T;
  onPick: (value: T) => void;
  label: string;
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={String(option.value)}
          role="radio"
          aria-checked={option.value === value}
          className={option.value === value ? "on" : undefined}
          title={option.hint}
          onClick={() => onPick(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  icon,
  title,
  text,
  on,
  onChange,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={`setting-toggle${on ? " on" : ""}`}
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
    >
      <span className="setting-icon">{icon}</span>
      <span className="setting-words">
        <b>{title}</b>
        <small>{text}</small>
      </span>
      <i className="switch" aria-hidden />
    </button>
  );
}

function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section className="setting-group">
      <header>
        <h3>{title}</h3>
        {hint && <small>{hint}</small>}
      </header>
      {children}
    </section>
  );
}

export function SectionSettings({ id }: { id: string }) {
  const section = useApp((state) => state.board?.sections[id]);
  const options = useApp(useShallow((state) => intentOf(state.config, id)));
  const view = options.view;
  const isDefault = useApp((state) => state.config?.defaultSection === id);
  const isArchive = useApp((state) => state.config?.archiveSection === id);
  const notes = useApp((state) =>
    state.board
      ? Object.values(sectionsOfCards(state.board)).filter((section) => section === id).length
      : 0,
  );
  const inner = useApp((state) => {
    const sections = state.board?.sections ?? {};
    return Object.keys(sections).filter((child) => parentSection(sections, child) === id).length;
  });
  const next = useApp((state) =>
    state.board ? nextSectionOf(state.config, state.board, id) : null,
  );
  const others = useApp(
    useShallow((state) => {
      const sections = state.board?.sections ?? {};
      return Object.keys(sections)
        .filter((other) => other !== id)
        .map((other) => `${other}\u0000${sectionPath(sections, other).join(" / ")}`);
    }),
  )
    .map((pair) => pair.split("\u0000") as [string, string])
    .sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  if (!section) return null;

  return (
    <div className="section-settings" style={{ ["--hue" as string]: section.hue }}>
      <div className="setting-head">
        <span className="setting-swatch" aria-hidden />
        <AutoTextarea
          className="note-title setting-name"
          value={section.name}
          placeholder="Section name"
          autoFocus
          autoSelect
          onChange={(event) => updateSection(id, { name: event.target.value.replace(/\n/g, " ") })}
        />
        <span className="setting-count">{notes === 1 ? "1 note" : `${notes} notes`}</span>
      </div>
      <AutoTextarea
        className="setting-purpose"
        value={section.note}
        placeholder="What is this section for? Shown beside its name, and read by agents."
        onChange={(event) => updateSection(id, { note: event.target.value })}
      />

      <Group title="Colour">
        <HuePicker
          value={section.hue}
          onPick={(hue) => hue !== undefined && updateSection(id, { hue })}
        />
      </Group>

      <Group title="Show notes as" hint={VIEWS.find((option) => option.value === view)?.hint}>
        <Choice
          label="Show notes as"
          options={VIEWS}
          value={view}
          onPick={(value) => setSectionLayout(id, { view: value })}
        />
      </Group>

      <Group title="Columns" hint="The section becomes as wide as they need">
        <Choice
          label="Columns"
          options={COLUMNS}
          value={options.cardColumns}
          onPick={(value) => setSectionLayout(id, { cardColumns: value })}
        />
      </Group>

      <Group title="Order" hint="Used whenever the section is tidied">
        <div className="setting-row">
          <Choice
            label="Order"
            options={SORTS}
            value={options.cardOrder}
            onPick={(value) => setSectionLayout(id, { cardOrder: value })}
          />
          <button
            type="button"
            className="setting-action"
            onClick={() => tidy(id)}
            title="Arrange the notes in this section now"
          >
            <Wand2 size={14} />
            Tidy now
          </button>
        </div>
      </Group>

      {inner > 0 && (
        <Group
          title="Arrange sections inside"
          hint={ARRANGES.find((option) => option.value === options.arrange)?.hint}
        >
          <Choice
            label="Arrange sections inside"
            options={ARRANGES}
            value={options.arrange}
            onPick={(value) => setSectionLayout(id, { arrange: value })}
          />
          {options.arrange === "grid" && (
            <div className="setting-row setting-sub">
              <span className="setting-label">Per row</span>
              <Choice
                label="Sections per row"
                options={GRID_COLUMNS}
                value={options.columns}
                onPick={(value) => setSectionLayout(id, { columns: value })}
              />
            </div>
          )}
          {options.arrange !== "free" && (
            <>
              <div className="setting-row setting-sub">
                <span className="setting-label">Order</span>
                <Choice
                  label="Order of the sections"
                  options={SECTION_ORDERS}
                  value={options.order}
                  onPick={(value) => setSectionLayout(id, { order: value })}
                />
              </div>
              <Toggle
                icon={<Maximize2 size={16} />}
                title="Stretch to fit"
                text="Sections in a row become equally tall and sections in a column equally wide, so they fill this section edge to edge. The spacing is fixed."
                on={options.align === "stretch"}
                onChange={(on) => setSectionLayout(id, { align: on ? "stretch" : "start" })}
              />
            </>
          )}
        </Group>
      )}

      <Group
        title="Next section"
        hint="Where a note goes on ⌘Enter. Notes still move anywhere by hand."
      >
        <select
          className="setting-select"
          aria-label="Next section"
          value={next ?? ""}
          onChange={(event) => setNextSection(id, event.target.value || null)}
        >
          <option value="">None</option>
          {others.map(([other, path]) => (
            <option key={other} value={other}>
              {path}
            </option>
          ))}
        </select>
      </Group>

      <Group title="On this board">
        <Toggle
          icon={<Inbox size={16} />}
          title="New notes land here"
          text="Notes that name no section, from you or from an agent, are placed in this one."
          on={isDefault}
          onChange={(on) => setSectionRole(id, "default", on)}
        />
        <Toggle
          icon={<Archive size={16} />}
          title="Archive"
          text="Archived notes are moved here and left out of an agent's overview."
          on={isArchive}
          onChange={(on) => setSectionRole(id, "archive", on)}
        />
      </Group>

      <footer className="setting-foot">
        <button
          type="button"
          className="setting-danger"
          onClick={() => removeSection(id)}
          title="Removes only the box. Its notes stay on the board."
        >
          <Trash2 size={14} />
          Remove section
        </button>
      </footer>
    </div>
  );
}
