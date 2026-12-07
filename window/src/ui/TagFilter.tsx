import { Check, ListFilter, Search, X } from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { TagChoice } from "../domain/filter";
import { namespaceOf, tagChoices, tagUse } from "../domain/filter";
import { tagColour, tagColours } from "../domain/tags";
import { setFilter, setSearch, toggleFilterTag } from "../state/actions";
import { useApp } from "../state/store";
import { hueStyle } from "./colour";
import { Menu, MenuHint, MenuItem, MenuSeparator } from "./menu";

const CHIPS = 2;
const NO_TAGS: string[] = [];

export function TagName({ tag, short = false }: { tag: string; short?: boolean }) {
  const namespace = namespaceOf(tag);
  if (namespace === null) return <span className="tag-text">{tag}</span>;
  return (
    <span className="tag-text">
      {!short && <span className="tag-namespace">{namespace}/</span>}
      <span className="tag-rest">{tag.slice(namespace.length + 1)}</span>
    </span>
  );
}

function Picker({
  picked,
  anchor,
  inside,
  onClose,
}: {
  picked: string[];
  anchor: RefObject<HTMLButtonElement | null>;
  inside: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const cards = useApp((state) => state.board?.cards);
  const colours = useApp((state) => tagColours(state.config?.tags));
  const use = useMemo(() => tagUse(Object.values(cards ?? {})), [cards]);
  const [typed, setTyped] = useState("");
  const [active, setActive] = useState(0);
  const groups = useMemo(
    () => tagChoices(use, colours, picked, typed),
    [use, colours, picked, typed],
  );
  const flat = groups.flatMap((group) => group.tags);
  const current = Math.min(active, flat.length - 1);
  const list = useRef<HTMLDivElement>(null);

  const move = (to: number) => {
    setActive(to);
    list.current?.querySelector(`#filter-option-${to}`)?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (flat.length)
        move((current + (event.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (event.key === "Enter" && flat[current]) {
      toggleFilterTag(flat[current].name);
      setTyped("");
    } else if (event.key === "Backspace" && !typed && picked.length) {
      setFilter(picked.slice(0, -1));
    } else if (event.key === "Tab") {
      return onClose();
    } else {
      return;
    }
    event.preventDefault();
  };

  const option = (choice: TagChoice, index: number, inGroup: boolean) => (
    <div
      key={choice.name}
      id={`filter-option-${index}`}
      className={`menu-item filter-option${index === current ? " active" : ""}${choice.picked ? " picked" : ""}${choice.hue === undefined ? "" : " tinted"}`}
      style={choice.hue === undefined ? undefined : hueStyle(choice.hue)}
      role="option"
      aria-selected={choice.picked}
      title={choice.name}
      onPointerMove={() => index !== current && setActive(index)}
      onClick={() => toggleFilterTag(choice.name)}
    >
      <span className="filter-check" aria-hidden>
        {choice.picked && <Check size={11} strokeWidth={3} />}
      </span>
      <span className="filter-dot" aria-hidden />
      <TagName tag={choice.name} short={inGroup} />
      <small>{choice.count || (choice.picked ? "none" : "")}</small>
    </div>
  );

  let index = 0;
  return (
    <Menu
      anchor={anchor}
      inside={[inside]}
      role="dialog"
      focus="none"
      label="Filter by tags"
      className="filter-picker"
      onClose={onClose}
    >
      <label className="menu-search">
        <ListFilter size={15} />
        <input
          value={typed}
          placeholder="Filter by tag…"
          spellCheck={false}
          role="combobox"
          aria-expanded
          aria-controls="filter-options"
          aria-activedescendant={flat.length ? `filter-option-${current}` : undefined}
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div
        ref={list}
        id="filter-options"
        className="filter-options"
        role="listbox"
        aria-multiselectable
      >
        {groups.map((group) => (
          <div
            key={group.namespace ?? ""}
            className="filter-group"
            role="group"
            aria-label={group.namespace ?? "Tags"}
          >
            {group.namespace !== null && (
              <div className="menu-group-label filter-group-name">{group.namespace}/</div>
            )}
            {group.tags.map((choice) => option(choice, index++, group.namespace !== null))}
          </div>
        ))}
        {!flat.length && (
          <MenuHint>
            {typed ? `No tag holds “${typed}”.` : "No card on this board has a tag yet."}
          </MenuHint>
        )}
      </div>
      {picked.length > 0 && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<X size={15} />}
            label="Show every card"
            onSelect={() => {
              setFilter([]);
              onClose();
            }}
          />
        </>
      )}
      <div className="filter-foot">
        Cards without every picked tag are dimmed. ⌥-click a tag on a card to filter by it.
      </div>
    </Menu>
  );
}

function Chip({ tag }: { tag: string }) {
  const hue = useApp((state) => tagColour(tagColours(state.config?.tags), tag)?.hue);
  const unused = useApp(
    (state) =>
      !Object.values(state.board?.cards ?? {}).some(
        (card) => !card.deleted && card.tags.includes(tag),
      ),
  );
  return (
    <span
      className={`chip filter-chip${hue === undefined ? "" : " tinted"}${unused ? " unused" : ""}`}
      style={hue === undefined ? undefined : hueStyle(hue)}
      title={unused ? `${tag}: no card carries this tag` : tag}
    >
      <i className="chip-dot" aria-hidden />
      <TagName tag={tag} />
      <button
        type="button"
        aria-label={`Stop filtering by ${tag}`}
        onClick={() => toggleFilterTag(tag)}
      >
        <X size={11} />
      </button>
    </span>
  );
}

function SearchChip() {
  const search = useApp((state) => state.search);
  if (!search.trim()) return null;
  return (
    <span className="chip search-chip" title={`Only cards holding “${search}” are shown in full`}>
      <Search size={11} />
      <span className="search-chip-text">“{search}”</span>
      <button type="button" aria-label="Show every card again" onClick={() => setSearch("")}>
        <X size={11} />
      </button>
    </span>
  );
}

export function TagFilter() {
  const picked = useApp((state) => state.board?.ui.filter) ?? NO_TAGS;
  const [isOpen, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const tip = picked.length
    ? `Filtering by ${picked.length === 1 ? "one tag" : `${picked.length} tags`}`
    : "Filter by tags";

  return (
    <div ref={box} className={`tag-filter${picked.length ? " filtering" : ""}`}>
      <SearchChip />
      <button
        ref={button}
        type="button"
        className={`icon-button filter-button${isOpen || picked.length ? " active" : ""}`}
        data-tip={tip}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <ListFilter size={16} />
        {picked.length > 0 && <span className="filter-count">{picked.length}</span>}
      </button>
      {picked.length > 0 && (
        <div className="filter-chips">
          {picked.slice(0, CHIPS).map((tag) => (
            <Chip key={tag} tag={tag} />
          ))}
        </div>
      )}
      {picked.length > CHIPS && (
        <button
          type="button"
          className="filter-more"
          data-tip={`Also ${picked.slice(CHIPS).join(", ")}`}
          onClick={() => setOpen(true)}
        >
          +{picked.length - CHIPS}
        </button>
      )}
      {picked.length > 0 && (
        <button
          type="button"
          className="filter-clear"
          data-tip="Show every card"
          aria-label="Show every card"
          onClick={() => setFilter([])}
        >
          <X size={13} />
        </button>
      )}
      {isOpen && <Picker picked={picked} anchor={button} inside={box} onClose={close} />}
    </div>
  );
}
