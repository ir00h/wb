import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronUp,
  Columns3,
  Copy,
  FileText,
  FolderOpen,
  FolderPlus,
  Hash,
  Keyboard,
  Layers,
  ListFilter,
  Loader,
  Magnet,
  Maximize,
  Maximize2,
  MoveRight,
  PanelLeft,
  PanelRight,
  Redo2,
  RotateCcw,
  ScanSearch,
  ScrollText,
  Search,
  Settings2,
  SquareDashed,
  StickyNote,
  Undo2,
  X,
} from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { tagChoices, tagUse } from "../domain/filter";
import {
  liveCards,
  parentSection,
  readingOrder,
  sectionOfCard,
  sectionPath,
} from "../domain/geometry";
import type { WorkspaceHit } from "../domain/outside";
import type { NoteDoc, SectionDoc } from "../domain/palette";
import {
  boardPath,
  boardTree,
  findActions,
  findBoards,
  findNotes,
  findSections,
  initials,
  marked,
  noteDoc,
  queryWords,
} from "../domain/palette";
import { colourOf, tagColours } from "../domain/tags";
import { cardLabel, plainLine } from "../domain/text";
import {
  addToStack,
  chooseWorkspace,
  createBoard,
  duplicateBoard,
  moveCardToSection,
  open,
  openRules,
  renameStackOf,
  restoreLastDeleted,
  setFilter,
  setFullScreen,
  setSearch,
  stackCards,
  toggleFilterTag,
  useHasRules,
} from "../state/actions";
import { searchOtherBoards } from "../state/links";
import { openNeighbour } from "../state/order";
import { sectionsOfCards } from "../state/sectionOf";
import { openBoard } from "../state/session";
import { stackIndex } from "../state/stacks";
import { hueOfBoard, useApp } from "../state/store";
import { ADDABLES, addBoardInside } from "./adding";
import { keysOf, runCommand } from "./commands";
import { Dialog } from "./Dialog";
import { Keys } from "./menu";
import { followLink, showItem } from "./navigate";
import type { PalettePage } from "./overlays";
import { closeOverlay } from "./overlays";
import { Tile } from "./Tile";

interface Row {
  key: string;
  title: ReactNode;
  detail?: ReactNode;
  tile: ReactNode;
  keys?: string | undefined;
  verb: string;
  full?: boolean;
  page?: PalettePage;
  checked?: boolean;
  stay?: boolean;
  run?: (full: boolean) => void;
}

interface Group {
  key: string;
  label: string;
  rows: Row[];
  loading?: boolean;
}

const CAP: Record<string, number> = {
  recent: 6,
  notes: 6,
  sections: 4,
  boards: 5,
  elsewhere: 6,
  actions: 8,
};
const MOST = 40;
const SEARCH_DELAY = 160;

function Marked({ text, words }: { text: string; words: string[] }) {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const part of marked(text, words)) {
    nodes.push(
      part.hit ? (
        <mark key={offset} className="palette-hit">
          {part.text}
        </mark>
      ) : (
        part.text
      ),
    );
    offset += part.text.length;
  }
  return <>{nodes}</>;
}

function Detail({ parts }: { parts: ReactNode[] }) {
  const shown: ReactNode[] = [];
  for (const part of parts) {
    if (part === null || part === undefined || part === "" || part === false) continue;
    shown.push(
      <span key={shown.length} className="palette-part">
        {shown.length > 0 && <i className="palette-dot" aria-hidden />}
        {part}
      </span>,
    );
  }
  return <>{shown}</>;
}

const iconTile = (Icon: LucideIcon, hue?: number) => (
  <Tile {...(hue === undefined ? {} : { hue })} icon={<Icon size={11} strokeWidth={2.4} />} />
);

function useElsewhere(query: string): { hits: WorkspaceHit[]; loading: boolean } {
  const wanted = query.trim();
  const [answer, setAnswer] = useState<{ query: string; hits: WorkspaceHit[] } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const timer = window.setTimeout(
      () =>
        void searchOtherBoards(wanted).then(
          (hits) => current && setAnswer({ query: wanted, hits }),
        ),
      SEARCH_DELAY,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [wanted]);
  if (!wanted) return { hits: [], loading: false };
  return { hits: answer?.hits ?? [], loading: answer?.query !== wanted };
}

function useNoteDocs(): NoteDoc[] {
  const board = useApp((state) => state.board);
  const tags = useApp((state) => state.config?.tags);
  return useMemo(() => {
    if (!board) return [];
    const colours = tagColours(tags);
    const ofCard = sectionsOfCards(board);
    return liveCards(board).map(([id, card]) =>
      noteDoc(
        id,
        cardLabel(card),
        card.body,
        card.tags,
        sectionPath(board.sections, ofCard[id] ?? null),
        colourOf(card, colours)?.hue,
      ),
    );
  }, [tags, board]);
}

function useSectionDocs(): SectionDoc[] {
  const sections = useApp((state) => state.board?.sections);
  return useMemo(
    () =>
      Object.entries(sections ?? {})
        .sort(([, a], [, b]) => readingOrder(a, b))
        .map(([id, section]) => ({
          id,
          name: section.name,
          path: sectionPath(sections ?? {}, parentSection(sections ?? {}, id)),
          note: section.note,
          hue: section.hue,
        })),
    [sections],
  );
}

type Action = Omit<Row, "title"> & { title: string; keywords: string };

function useActions(): Action[] {
  const openItem = useApp((state) => state.open);
  const outlineOpen = useApp((state) => state.board?.ui.outlineOpen);
  const snap = useApp((state) => state.board?.ui.snap !== false);
  const fullScreen = useApp((state) => state.fullScreen);
  const narrowed = useApp(
    (state) => !!state.search.trim() || (state.board?.ui.filter.length ?? 0) > 0,
  );
  const canBack = useApp((state) => state.history.back.length > 0);
  const canForward = useApp((state) => state.history.forward.length > 0);
  const hasSelection = useApp((state) => state.selected.length > 0);
  const deleted = useApp((state) =>
    Object.values(state.board?.cards ?? {}).some((card) => card.deleted),
  );
  const hasRules = useHasRules();
  const hasNext = useApp((state) => openNeighbour(state, 1) !== null);
  const hasPrevious = useApp((state) => openNeighbour(state, -1) !== null);
  const cardOpen = openItem?.type === "card";
  const action = (
    key: string,
    title: string,
    icon: LucideIcon,
    run: (() => void) | null,
    more: Partial<Action> = {},
  ): Action => ({
    key: `action-${key}`,
    title,
    tile: iconTile(icon),
    verb: more.page ? "Open" : "Run",
    keywords: "",
    ...(run ? { run: () => run() } : {}),
    ...more,
  });
  const command = (
    id: string,
    title: string,
    icon: LucideIcon,
    more: Partial<Action> = {},
  ): Action =>
    action(id, title, icon, () => runCommand(id), { keys: keysOf(id) || undefined, ...more });
  return [
    ...ADDABLES.map((thing) =>
      command(
        thing.command,
        thing.kind === "picture"
          ? "Add pictures…"
          : thing.kind === "whiteboard"
            ? "New whiteboard inside this one"
            : `New ${thing.name.toLowerCase()}`,
        thing.icon,
        { keywords: `add create ${thing.tip}` },
      ),
    ),
    action("new-board", "New board…", FolderPlus, null, {
      page: "new-board",
      keywords: "create add workspace",
    }),
    action("filter", "Filter by tag…", ListFilter, null, {
      page: "tags",
      keywords: "tags dim show only",
    }),
    ...(cardOpen
      ? [
          action("move", "Move this note to a section…", MoveRight, null, {
            page: "move",
            keywords: "section put place",
          }),
        ]
      : []),
    ...(hasSelection
      ? [
          command("stack", "Stack the selected notes, or rename their stack…", Layers, {
            keywords: "stack pile group together rename",
          }),
        ]
      : []),
    ...(hasSelection
      ? [
          command("move-next", "Move the selected notes to the next section", MoveRight, {
            keywords: "next section workflow advance done forward",
          }),
        ]
      : []),
    ...(cardOpen && !fullScreen
      ? [
          command("full-screen", "Show this note full screen", Maximize2, {
            keywords: "focus read write",
          }),
        ]
      : []),
    ...(hasNext
      ? [
          command("next-note", "Next note", ChevronDown, {
            keywords: "following down outline step browse",
          }),
        ]
      : []),
    ...(hasPrevious
      ? [
          command("previous-note", "Previous note", ChevronUp, {
            keywords: "before up outline step browse",
          }),
        ]
      : []),
    ...(narrowed
      ? [
          action(
            "clear",
            "Show every card again",
            X,
            () => {
              setSearch("");
              setFilter([]);
            },
            { keywords: "clear filter search reset" },
          ),
        ]
      : []),
    action(
      "rules",
      hasRules ? "Open the board's rules" : "Write rules for agents",
      ScrollText,
      () => void openRules(),
      { keywords: "agents instructions" },
    ),
    action("settings", "Board settings", Settings2, () => open({ type: "settings" }), {
      keywords: "rename colour color delete duplicate board",
    }),
    action("duplicate", "Duplicate this board", Copy, () => void duplicateBoard(), {
      keywords: "copy board",
    }),
    command("outline", outlineOpen ? "Hide the outline" : "Show the outline", PanelLeft, {
      keywords: "sidebar left toggle",
    }),
    command("panel", openItem ? "Hide the panel" : "Show the panel", PanelRight, {
      keywords: "sidebar right toggle",
    }),
    command("snap", snap ? "Turn snapping off" : "Turn snapping on", Magnet, {
      keywords: "snap align guides lines magnet drag toggle",
    }),
    command("fit-all", "Fit everything", Maximize, { keywords: "zoom view all" }),
    ...(hasSelection
      ? [command("fit-selection", "Zoom to the selection", ScanSearch, { keywords: "view" })]
      : []),
    ...(canBack
      ? [command("back", "Back to the board before", Undo2, { keywords: "previous history" })]
      : []),
    ...(canForward ? [command("forward", "Forward", Redo2, { keywords: "next history" })] : []),
    ...(deleted
      ? [
          action("restore", "Restore the last deleted card", RotateCcw, restoreLastDeleted, {
            keywords: "undelete trash bring back",
          }),
        ]
      : []),
    command("shortcuts", "Keyboard shortcuts", Keyboard, { keywords: "keys help" }),
    action("folder", "Change the boards folder…", FolderOpen, () => void chooseWorkspace(), {
      keywords: "workspace location directory",
    }),
  ];
}

function useRootGroups(query: string): Group[] {
  const words = queryWords(query);
  const boardId = useApp((state) => state.boardId);
  const boards = useApp((state) => state.boards);
  const openHue = useApp((state) =>
    state.boardId === null ? undefined : hueOfBoard(state, state.boardId),
  );
  const recent = useApp((state) => state.recent);
  const cards = useApp((state) => state.board?.cards);
  const notes = useNoteDocs();
  const sections = useSectionDocs();
  const actions = useActions();
  const elsewhere = useElsewhere(query);
  const order = useMemo(() => boardTree(boards).map(({ board }) => board.id), [boards]);

  const hueOf = (id: string) =>
    id === boardId ? openHue : boards.find((board) => board.id === id)?.hue;
  const noteRow = (doc: NoteDoc, excerpt: string | null): Row => {
    const card = cards?.[doc.id];
    return {
      key: `note-${doc.id}`,
      title: <Marked text={doc.title} words={words} />,
      detail: (
        <Detail
          parts={[
            doc.section.join(" › "),
            doc.tags.length ? doc.tags.map((tag) => `#${tag}`).join(" ") : null,
            excerpt && <Marked text={excerpt} words={words} />,
          ]}
        />
      ),
      tile: iconTile(
        card?.kind === "board"
          ? Layers
          : card?.kind === "rules"
            ? ScrollText
            : doc.title && card?.title
              ? FileText
              : StickyNote,
        doc.hue,
      ),
      verb: "Open",
      full: card?.kind !== "board",
      run: (full) => {
        showItem({ type: "card", id: doc.id });
        if (full) setFullScreen(true);
      },
    };
  };
  const boardRow = (id: string, name: string, count: number, prefix = "board"): Row => {
    const path = boardPath(boards, id);
    const hue = hueOf(id);
    const index = order.indexOf(id);
    return {
      key: `${prefix}-${id}`,
      title: <Marked text={name} words={words} />,
      detail: (
        <Detail
          parts={[
            id === boardId ? "Open now" : null,
            path.length ? `in ${path.join(" › ")}` : "Top level",
            count ? `${count} ${count === 1 ? "card" : "cards"}` : "Empty",
          ]}
        />
      ),
      tile: <Tile {...(hue === undefined ? {} : { hue })} letters={initials(name)} />,
      keys: index >= 0 && index < 9 ? `⌘${index + 1}` : undefined,
      verb: "Switch",
      run: () => void (id !== boardId && openBoard(id)),
    };
  };

  if (!words.length) {
    const recentRows: Row[] = [];
    for (const item of recent) {
      if (item.type === "board") {
        const info = boards.find((board) => board.id === item.id);
        if (info && item.id !== boardId)
          recentRows.push(boardRow(info.id, info.name, info.cards, "recent-board"));
      } else if (item.board === boardId) {
        const doc = notes.find((note) => note.id === item.id);
        if (doc) recentRows.push({ ...noteRow(doc, null), key: `recent-note-${doc.id}` });
      } else {
        const info = boards.find((board) => board.id === item.board);
        if (info)
          recentRows.push({
            key: `recent-note-${item.board}#${item.id}`,
            title: item.title,
            detail: <Detail parts={[`on ${info.name}`]} />,
            tile: iconTile(FileText, info.hue),
            verb: "Open",
            full: true,
            run: (full) =>
              void followLink(item.board, item.id).then(() => full && setFullScreen(true)),
          });
      }
    }
    return [
      { key: "recent", label: "Recent", rows: recentRows },
      { key: "all-actions", label: "Actions", rows: actions },
    ];
  }

  const filterRow: Row = {
    key: "canvas-filter",
    title: (
      <>
        Show only cards matching “<b>{query.trim()}</b>”
      </>
    ),
    detail: "Dims the other cards on the canvas; the outline lists only these",
    tile: iconTile(ScanSearch, 220),
    verb: "Apply",
    run: () => setSearch(query.trim()),
  };
  const boardNames = new Map(boards.map((board) => [board.id, board]));
  return [
    { key: "canvas", label: "This board", rows: [filterRow] },
    {
      key: "notes",
      label: "Notes",
      rows: findNotes(notes, query).map((hit) => noteRow(hit.doc, hit.excerpt)),
    },
    {
      key: "sections",
      label: "Sections",
      rows: findSections(sections, query).map(({ section }) => {
        const count = notes.filter(
          (note) => note.section.length && note.section[note.section.length - 1] === section.name,
        ).length;
        return {
          key: `section-${section.id}`,
          title: <Marked text={section.name} words={words} />,
          detail: (
            <Detail
              parts={[
                section.path.length ? section.path.join(" › ") : null,
                `${count} ${count === 1 ? "note" : "notes"}`,
                section.note ? plainLine(section.note) : null,
              ]}
            />
          ),
          tile: iconTile(SquareDashed, section.hue),
          verb: "Open settings",
          run: () => showItem({ type: "section", id: section.id }),
        };
      }),
    },
    {
      key: "boards",
      label: "Boards",
      rows: findBoards(boards, query).map(({ board }) =>
        boardRow(
          board.id,
          board.id === boardId ? (useApp.getState().board?.name ?? board.name) : board.name,
          board.cards,
        ),
      ),
    },
    {
      key: "elsewhere",
      label: "Notes on other boards",
      loading: elsewhere.loading,
      rows: elsewhere.hits.map((hit) => {
        const excerpt = plainLine(hit.excerpt);
        return {
          key: `elsewhere-${hit.board}#${hit.id}`,
          title: <Marked text={hit.title} words={words} />,
          detail: (
            <Detail
              parts={[
                [
                  boardNames.get(hit.board)?.name ?? hit.boardName,
                  ...(hit.section ? hit.section.split(" / ") : []),
                ].join(" › "),
                hit.tags.length ? hit.tags.map((tag) => `#${tag}`).join(" ") : null,
                excerpt && excerpt !== hit.title ? (
                  <Marked key="excerpt" text={excerpt} words={words} />
                ) : null,
              ]}
            />
          ),
          tile: iconTile(FileText, boardNames.get(hit.board)?.hue),
          verb: "Open",
          full: true,
          run: (full: boolean) =>
            void followLink(hit.board, hit.id).then(() => full && setFullScreen(true)),
        };
      }),
    },
    { key: "actions", label: "Actions", rows: findActions(actions, query) },
  ];
}

function useTagGroups(query: string): Group[] {
  const cards = useApp((state) => state.board?.cards);
  const tags = useApp((state) => state.config?.tags);
  const picked = useApp((state) => state.board?.ui.filter) ?? [];
  const use = useMemo(() => tagUse(Object.values(cards ?? {})), [cards]);
  const groups = tagChoices(use, tagColours(tags), picked, query);
  const rows: Row[] = groups.flatMap((group) =>
    group.tags.map((choice) => ({
      key: `tag-${choice.name}`,
      title: choice.name,
      detail: choice.count
        ? `${choice.count} ${choice.count === 1 ? "card" : "cards"}`
        : "No card carries it",
      tile: iconTile(Hash, choice.hue),
      verb: "Toggle",
      checked: choice.picked,
      stay: true,
      run: () => toggleFilterTag(choice.name),
    })),
  );
  const clear: Row[] = picked.length
    ? [
        {
          key: "tags-clear",
          title: "Show every card",
          detail: `Filtering by ${picked.join(", ")}`,
          tile: iconTile(X),
          verb: "Run",
          stay: true,
          run: () => setFilter([]),
        },
      ]
    : [];
  return [
    {
      key: "tags",
      label: picked.length ? `Tags · ${picked.length} picked` : "Tags",
      rows: [...clear, ...rows],
    },
  ];
}

function useMoveGroups(query: string): Group[] {
  const cardId = useApp((state) => (state.open?.type === "card" ? state.open.id : null));
  const current = useApp((state) =>
    cardId && state.board ? (sectionsOfCards(state.board)[cardId] ?? null) : null,
  );
  const label = useApp((state) =>
    cardId && state.board?.cards[cardId] ? cardLabel(state.board?.cards[cardId]) : "",
  );
  const sections = useSectionDocs();
  if (!cardId) return [{ key: "move", label: "Open a note first", rows: [] }];
  const found = query.trim() ? findSections(sections, query).map((hit) => hit.section) : sections;
  const rows: Row[] = found.map((section) => ({
    key: `move-${section.id}`,
    title: section.name,
    detail: section.path.length ? `in ${section.path.join(" › ")}` : undefined,
    tile: iconTile(SquareDashed, section.hue),
    verb: "Move",
    checked: section.id === current,
    run: () => moveCardToSection(cardId, section.id),
  }));
  const outside: Row = {
    key: "move-none",
    title: "Outside every section",
    detail: "On free space beside the board",
    tile: iconTile(X),
    verb: "Move",
    checked: current === null,
    run: () => moveCardToSection(cardId, null),
  };
  return [
    {
      key: "move",
      label: `Move “${label}” to`,
      rows: [
        ...rows,
        ...(!query.trim() || "outside".includes(query.trim().toLowerCase()) ? [outside] : []),
      ],
    },
  ];
}

function useStackGroups(query: string): Group[] {
  const selected = useApp((state) => state.selected);
  const board = useApp((state) => state.board);
  const name = query.trim();
  const ids = selected.filter((id) => {
    const card = board?.cards[id];
    return card !== undefined && !card.deleted;
  });
  const [first] = ids;
  if (!board || first === undefined)
    return [{ key: "stack", label: "Select the notes to stack first", rows: [] }];
  const { stacks, ofCard } = stackIndex(board);
  const own = ofCard.get(first);
  const section = sectionOfCard(board, first);
  const rows: Row[] = [];
  if (own && ids.every((id) => ofCard.get(id) === own))
    rows.push({
      key: "stack-rename",
      title: name ? `Rename “${own.name}” to “${name}”` : `Type a new name for “${own.name}”`,
      tile: iconTile(Layers),
      verb: "Rename",
      ...(name ? { run: () => renameStackOf(first, name) } : { stay: true }),
    });
  const count = ids.length === 1 ? "this note" : `${ids.length} notes`;
  rows.push({
    key: "stack-new",
    title: name ? `Stack ${count} as “${name}”` : `Type a name to stack ${count}`,
    detail: "A pile taking one card’s room, newest on top",
    tile: iconTile(Layers),
    verb: "Stack",
    ...(name ? { run: () => stackCards(ids, name) } : { stay: true }),
  });
  const words = name.toLowerCase();
  for (const stack of stacks.values()) {
    const [head] = stack.cards;
    if (
      head === undefined ||
      stack.section !== section ||
      stack === own ||
      (words && !stack.name.toLowerCase().includes(words))
    )
      continue;
    rows.push({
      key: `stack-join-${stack.key}`,
      title: `Add ${count} to “${stack.name}”`,
      detail: `${stack.cards.length} notes`,
      tile: iconTile(Layers),
      verb: "Add",
      run: () => addToStack(ids, head),
    });
  }
  return [{ key: "stack", label: "Stack", rows }];
}

function useNewBoardGroups(query: string): Group[] {
  const here = useApp((state) => state.board?.name);
  const name = query.trim();
  const rows: Row[] = [
    {
      key: "new-top",
      title: name ? `Make “${name}” at the top level` : "Type a name for the board",
      detail: "A board of its own in your boards folder",
      tile: iconTile(FolderPlus),
      verb: "Create",
      ...(name ? { run: () => void createBoard(name) } : { stay: true }),
    },
    {
      key: "new-inside",
      title: name ? `Make “${name}” inside “${here}”` : `Or one inside “${here}”`,
      detail: "With a whiteboard card on this board that opens it",
      tile: iconTile(Layers),
      verb: "Create",
      ...(name ? { run: () => void addBoardInside(name) } : { stay: true }),
    },
  ];
  return [{ key: "new-board", label: "New board", rows }];
}

const PLACEHOLDER: Record<PalettePage | "root", string> = {
  root: "Search notes, sections, boards and actions…",
  tags: "Filter by tag…",
  move: "Find a section…",
  "new-board": "Name of the new board",
  stack: "Name of the stack",
};

function capped(
  groups: Group[],
  expanded: ReadonlySet<string>,
  expand: (key: string) => void,
): Group[] {
  return groups.map((group) => {
    const cap = expanded.has(group.key) ? MOST : (CAP[group.key] ?? MOST);
    if (group.rows.length <= cap) return group;
    const more: Row = {
      key: `${group.key}-more`,
      title: expanded.has(group.key)
        ? `${group.rows.length - cap} more not shown: type more to narrow`
        : `Show all ${group.rows.length}`,
      tile: iconTile(ChevronsDown),
      verb: "Show all",
      stay: true,
      ...(expanded.has(group.key) ? {} : { run: () => expand(group.key) }),
    };
    return { ...group, rows: [...group.rows.slice(0, cap), more] };
  });
}

export function Palette({ page: firstPage }: { page: PalettePage | null }) {
  const [pages, setPages] = useState<{ page: PalettePage; query: string }[]>(
    firstPage ? [{ page: firstPage, query: "" }] : [],
  );
  const [query, setQuery] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const page = pages[pages.length - 1]?.page ?? null;

  const root = useRootGroups(page ? "" : query);
  const tags = useTagGroups(page === "tags" ? query : "");
  const move = useMoveGroups(page === "move" ? query : "");
  const newBoard = useNewBoardGroups(page === "new-board" ? query : "");
  const stack = useStackGroups(page === "stack" ? query : "");
  const groups = capped(
    (page === "tags"
      ? tags
      : page === "move"
        ? move
        : page === "new-board"
          ? newBoard
          : page === "stack"
            ? stack
            : root
    ).filter((group) => group.rows.length || group.loading),
    expanded,
    (key) => setExpanded(new Set([...expanded, key])),
  );
  const rows = groups.flatMap((group) => group.rows);
  const found = rows.findIndex((row) => row.key === activeKey);
  const active = Math.max(found, 0);
  const current = rows[active];

  useEffect(() => {
    list.current
      ?.querySelector(`[data-key="${CSS.escape(current?.key ?? "")}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [current?.key]);

  const type = (next: string) => {
    setQuery(next);
    setActiveKey(null);
    setExpanded(new Set());
  };
  const push = (next: PalettePage) => {
    setPages([...pages, { page: next, query }]);
    type("");
    input.current?.focus();
  };
  const back = () => {
    const last = pages[pages.length - 1];
    if (!last) return;
    setPages(pages.slice(0, -1));
    type(last.query);
    input.current?.focus();
  };
  const runRow = (row: Row | undefined, full: boolean) => {
    if (!row) return;
    if (row.page) return push(row.page);
    if (!row.run) return;
    if (!row.stay) closeOverlay();
    else setActiveKey(row.key);
    row.run(full);
  };
  const jumpGroup = (step: 1 | -1) => {
    const starts = groups.map((group) => {
      const [firstRow] = group.rows;
      return firstRow ? rows.indexOf(firstRow) : -1;
    });
    let at = 0;
    for (const [index, start] of starts.entries()) if (start <= active) at = index;
    const next = starts[(at + step + starts.length) % starts.length];
    const nextRow = next === undefined ? undefined : rows[next];
    if (nextRow) setActiveKey(nextRow.key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const command = event.metaKey || event.ctrlKey;
    const step =
      event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")
        ? 1
        : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")
          ? -1
          : 0;
    if (event.nativeEvent.isComposing) return;
    const stepped = rows[(active + step + rows.length) % rows.length];
    if (step && stepped) setActiveKey(stepped.key);
    else if (event.key === "Tab" && rows.length) jumpGroup(event.shiftKey ? -1 : 1);
    else if (event.key === "Enter") runRow(current, command);
    else if (event.key === "Backspace" && !query && pages.length) back();
    else if (event.key === "Escape") pages.length ? back() : closeOverlay();
    else if (command && /^[1-9]$/.test(event.key)) {
      const board = boardTree(useApp.getState().boards)[Number(event.key) - 1]?.board;
      if (board) {
        closeOverlay();
        if (board.id !== useApp.getState().boardId) void openBoard(board.id);
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const loading = groups.some((group) => group.loading);
  return (
    <Dialog label="Search and commands" className="palette" onClose={closeOverlay}>
      <div className="palette-head">
        {page ? (
          <button
            type="button"
            className="palette-back"
            aria-label="Back"
            data-tip="Back  Backspace"
            onClick={back}
          >
            <ArrowLeft size={17} />
          </button>
        ) : (
          <Search size={17} className="palette-glass" aria-hidden />
        )}
        <input
          ref={input}
          autoFocus
          value={query}
          placeholder={PLACEHOLDER[page ?? "root"]}
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-autocomplete="list"
          aria-activedescendant={current ? `palette-row-${active}` : undefined}
          onChange={(event) => type(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {page && (
          <span className="palette-page">
            {{ tags: "Tags", move: "Move note", "new-board": "New board", stack: "Stack" }[page]}
          </span>
        )}
      </div>
      <div
        ref={list}
        id="palette-list"
        className="palette-list"
        role="listbox"
        aria-label="Results"
      >
        {groups.map((group) => (
          <div
            key={group.key}
            className="palette-group"
            role="group"
            aria-labelledby={`palette-group-${group.key}`}
          >
            <div className="palette-group-label" id={`palette-group-${group.key}`}>
              {group.label}
              {group.loading && (
                <span className="palette-loading">
                  <Loader size={11} /> Searching…
                </span>
              )}
            </div>
            {group.rows.map((row) => {
              const index = rows.indexOf(row);
              return (
                <div
                  key={row.key}
                  id={`palette-row-${index}`}
                  data-key={row.key}
                  role="option"
                  aria-selected={index === active}
                  aria-checked={row.checked}
                  aria-disabled={!row.run && !row.page}
                  className={`palette-row${index === active ? " active" : ""}${!row.run && !row.page ? " inert" : ""}`}
                  onPointerMove={(event) =>
                    (event.movementX || event.movementY) &&
                    index !== active &&
                    setActiveKey(row.key)
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => runRow(row, event.metaKey || event.ctrlKey)}
                >
                  <span className="palette-tile">{row.tile}</span>
                  <span className="palette-words">
                    <span className="palette-title">{row.title}</span>
                    {row.detail && <span className="palette-detail">{row.detail}</span>}
                  </span>
                  {row.checked !== undefined && (
                    <span className={`palette-check${row.checked ? " on" : ""}`} aria-hidden>
                      {row.checked && <Check size={11} strokeWidth={3} />}
                    </span>
                  )}
                  {row.keys && <Keys keys={row.keys} />}
                  {row.page && <ChevronRight size={15} className="palette-chevron" />}
                </div>
              );
            })}
            {group.loading && !group.rows.length && (
              <div className="palette-row inert placeholder" aria-hidden>
                <span className="palette-tile">{iconTile(Columns3)}</span>
                <span className="palette-words">
                  <span className="palette-title">Looking through the other boards…</span>
                </span>
              </div>
            )}
          </div>
        ))}
        {!groups.length && (
          <div className="palette-empty">
            {page === "move" ? "Open a note to move it." : `Nothing matches “${query.trim()}”.`}
          </div>
        )}
      </div>
      <footer className="palette-footer">
        <span className="hint">
          <Keys keys="↑ ↓" strong /> Navigate
        </span>
        {current && (current.run || current.page) && (
          <span className="hint">
            <Keys keys="Enter" strong /> {current.page ? "Open" : current.verb}
          </span>
        )}
        {current?.full && (
          <span className="hint">
            <Keys keys="⌘Enter" strong /> Full screen
          </span>
        )}
        {pages.length > 0 && (
          <span className="hint">
            <Keys keys="Backspace" strong /> Back
          </span>
        )}
        <span className="hint">
          <Keys keys="Esc" strong /> {pages.length ? "Back" : "Close"}
        </span>
        {loading && <span className="palette-searching">Searching other boards…</span>}
      </footer>
    </Dialog>
  );
}
