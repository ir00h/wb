import type { BoardSnapshot } from "../bindings/BoardSnapshot";
import type { NoteId } from "../bindings/NoteId";
import type { SectionId } from "../bindings/SectionId";
import type { SectionNode } from "../bindings/SectionNode";
import { board, note, noteId, section, sectionId } from "./boards.fixture";
import { enclosing, type Rect } from "./geometry";
import { arrange, CARD_WIDTH } from "./makeRoom";
import { inSection, storedAsDrawn, storedWithGiven } from "./makeRoom.fixture";

const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 0x7fffffff;
const ID_LETTERS = "0123456789abcdefghijklmnopqrstuvwxyz";
const ID_LENGTH = 6;
const SEED_STRIDE = 7919;
const DEPTH = 3;
const LOOSE_SHARE = 0.15;
const ADDED_LOOSE_SHARE = 0.2;
const NESTED_SHARE = 0.5;
const HEIGHT_BASE = 40;
const HEIGHT_STEPS = 12;
const HEIGHT_STEP = 25;
const TALL_EXTRA = 900;
const GROWTH = 300;
const SHRINK = 30;
const SEEN = 0.5;
const EDGE_REACH = 20;
const ONTO_REACH = { x: 60, y: 40 } as const;
const NUDGE = 10;
const DRAG = 60;
const DRAGS = [
  [-DRAG, 0],
  [DRAG, 0],
  [0, -DRAG],
  [0, DRAG],
] as const;
const NUDGES = [
  [-NUDGE, 0],
  [NUDGE, 0],
  [0, -NUDGE],
  [0, NUDGE],
] as const;

export type Sizes = {
  readonly sections: number;
  readonly notes: number;
  readonly added: number;
  readonly tall: number;
};

export const LARGE: Sizes = { sections: 6, notes: 30, added: 12, tall: 0.05 };
export const SMALL: Sizes = { sections: 3, notes: 5, added: 1, tall: 0 };

export type Drawn = {
  readonly cards: ReadonlyMap<NoteId, Rect>;
  readonly boxes: ReadonlyMap<SectionId, Rect>;
  readonly sectionOf: ReadonlyMap<NoteId, SectionId | null>;
  readonly parentOf: ReadonlyMap<SectionId, SectionId | null>;
};

class Dice {
  constructor(private seed: number) {}

  next(): number {
    this.seed = (this.seed * LCG_MULTIPLIER + LCG_INCREMENT) & LCG_MODULUS;
    return this.seed / LCG_MODULUS;
  }

  below(count: number): number {
    return Math.floor(this.next() * count);
  }

  pick<T>(list: readonly T[]): T {
    return list[this.below(list.length)] as T;
  }

  id(prefix: string): string {
    return prefix + Array.from({ length: ID_LENGTH }, () => ID_LETTERS[this.below(36)]).join("");
  }

  height(): number {
    return HEIGHT_BASE + this.below(HEIGHT_STEPS) * HEIGHT_STEP;
  }
}

type Grown = { id: string; children: Grown[] };

const toNodes = (list: readonly Grown[]): SectionNode[] =>
  list.map((entry) => section(entry.id, entry.id, toNodes(entry.children)));

export class Session {
  snapshot: BoardSnapshot;
  readonly heights = new Map<NoteId, number>();

  constructor(snapshot: BoardSnapshot, heights: ReadonlyMap<NoteId, number>) {
    this.snapshot = snapshot;
    for (const [id, height] of heights) {
      this.heights.set(id, height);
    }
    this.keepGiven();
  }

  draw(pinned: ReadonlySet<NoteId> = new Set()): Drawn {
    const laid = arrange(this.snapshot, this.heights, pinned);
    const parentOf = new Map<SectionId, SectionId | null>();
    const walk = (nodes: readonly SectionNode[], parent: SectionId | null) => {
      for (const node of nodes) {
        parentOf.set(node.id, parent);
        walk(node.children, node.id);
      }
    };
    walk(this.snapshot.sections, null);
    return {
      cards: new Map(laid.cards.map((card) => [card.note, card.rect])),
      boxes: new Map(laid.frames.map((frame) => [frame.section.id, frame.rect])),
      sectionOf: new Map(laid.cards.map((card) => [card.note, card.section])),
      parentOf,
    };
  }

  keepGiven(): void {
    this.snapshot = storedWithGiven(this.snapshot, arrange(this.snapshot, this.heights));
  }

  storeAll(pinned: ReadonlySet<NoteId> = new Set()): void {
    this.snapshot = storedAsDrawn(this.snapshot, arrange(this.snapshot, this.heights, pinned));
  }

  drop(id: NoteId, to: { x: number; y: number }): void {
    this.dropAll([{ id, to }]);
  }

  dropAll(landings: readonly { id: NoteId; to: { x: number; y: number } }[]): void {
    const drawn = this.draw();
    const under = new Map(
      landings.map(({ id, to }) => [
        id,
        innermost(drawn.boxes, {
          x: to.x + CARD_WIDTH / 2,
          y: to.y + (this.heights.get(id) ?? 0) / 2,
        }),
      ]),
    );
    const places = new Map(landings.map(({ id, to }) => [id, to]));
    this.storeAll();
    this.snapshot = {
      ...this.snapshot,
      notes: this.snapshot.notes.map((card) =>
        under.has(card.id) ? { ...card, section: under.get(card.id) ?? null } : card,
      ),
      canvas: {
        ...this.snapshot.canvas,
        cards: this.snapshot.canvas.cards.map((card) => {
          const to = places.get(card.note);
          return to === undefined
            ? card
            : { note: card.note, ...to, section: inSection(under.get(card.note) ?? null) };
        }),
      },
    };
    this.storeAll(new Set(places.keys()));
  }

  add(notes: readonly { id: NoteId; section: SectionId | null; height: number }[]): void {
    for (const added of notes) {
      this.heights.set(added.id, added.height);
    }
    this.snapshot = {
      ...this.snapshot,
      notes: [
        ...this.snapshot.notes,
        ...notes.map((added) => note(added.id, added.id, added.section)),
      ],
    };
    this.keepGiven();
  }

  move(id: NoteId, to: SectionId): void {
    this.snapshot = {
      ...this.snapshot,
      notes: this.snapshot.notes.map((card) => (card.id === id ? { ...card, section: to } : card)),
    };
    this.keepGiven();
  }
}

function innermost(
  boxes: ReadonlyMap<SectionId, Rect>,
  at: { x: number; y: number },
): SectionId | null {
  let best: SectionId | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const [id, rect] of boxes) {
    const inside =
      at.x >= rect.x &&
      at.x <= rect.x + rect.width &&
      at.y >= rect.y &&
      at.y <= rect.y + rect.height;
    if (inside && rect.width * rect.height < bestArea) {
      best = id;
      bestArea = rect.width * rect.height;
    }
  }
  return best;
}

const seenHit = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width - SEEN &&
  b.x < a.x + a.width - SEEN &&
  a.y < b.y + b.height - SEEN &&
  b.y < a.y + a.height - SEEN;

function ancestors(drawn: Drawn, start: SectionId | null): Set<SectionId> {
  const out = new Set<SectionId>();
  for (let at = start; at !== null && !out.has(at); at = drawn.parentOf.get(at) ?? null) {
    out.add(at);
  }
  return out;
}

export function faults(drawn: Drawn): string[] {
  const out: string[] = [];
  for (const [id, rect] of drawn.cards) {
    const own = drawn.sectionOf.get(id) ?? null;
    const under = innermost(drawn.boxes, {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
    if (under !== own) {
      out.push(`card ${id} of ${own} is drawn in ${under}`);
    }
    const mine = ancestors(drawn, own);
    for (const [box, area] of drawn.boxes) {
      if (!mine.has(box) && seenHit(rect, area)) {
        out.push(`card ${id} covers the box of ${box}`);
        break;
      }
    }
  }
  const cards = [...drawn.cards];
  for (let i = 0; i < cards.length; i += 1) {
    for (let j = i + 1; j < cards.length; j += 1) {
      const [a, ra] = cards[i] as [NoteId, Rect];
      const [b, rb] = cards[j] as [NoteId, Rect];
      if (seenHit(ra, rb)) {
        out.push(`cards ${a} and ${b} overlap`);
      }
    }
  }
  const boxes = [...drawn.boxes];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const [a, ra] = boxes[i] as [SectionId, Rect];
      const [b, rb] = boxes[j] as [SectionId, Rect];
      if (!ancestors(drawn, a).has(b) && !ancestors(drawn, b).has(a) && seenHit(ra, rb)) {
        out.push(`boxes ${a} and ${b} overlap`);
      }
    }
  }
  return out;
}

const moved = (a: Rect, b: Rect): boolean =>
  Math.abs(a.x - b.x) > SEEN || Math.abs(a.y - b.y) > SEEN;
const resized = (a: Rect, b: Rect): boolean =>
  Math.abs(a.width - b.width) > SEEN || Math.abs(a.height - b.height) > SEEN;

type Thing = {
  readonly key: string;
  readonly box: SectionId | null;
  readonly owner: SectionId | null;
  readonly before: Rect;
  readonly after: Rect;
};

export function needless(before: Drawn, after: Drawn, sources: ReadonlySet<NoteId>): string[] {
  const things: Thing[] = [];
  for (const [id, rect] of before.cards) {
    const now = after.cards.get(id);
    if (now !== undefined) {
      things.push({
        key: `c:${id}`,
        box: null,
        owner: after.sectionOf.get(id) ?? null,
        before: rect,
        after: now,
      });
    }
  }
  for (const [id, rect] of before.boxes) {
    const now = after.boxes.get(id);
    if (now !== undefined) {
      things.push({
        key: `b:${id}`,
        box: id,
        owner: after.parentOf.get(id) ?? null,
        before: rect,
        after: now,
      });
    }
  }
  const reached = new Set<string>([...sources].map((id) => `c:${id}`));
  for (const id of after.cards.keys()) {
    if (!before.cards.has(id)) {
      reached.add(`c:${id}`);
    }
  }
  for (const id of after.boxes.keys()) {
    if (!before.boxes.has(id)) {
      reached.add(`b:${id}`);
    }
  }
  const sectionOfKey = (key: string): SectionId | null =>
    key.startsWith("c:")
      ? (after.sectionOf.get(key.slice(2) as NoteId) ?? null)
      : (key.slice(2) as SectionId);
  const rectNow = (key: string): Rect =>
    (key.startsWith("c:")
      ? after.cards.get(key.slice(2) as NoteId)
      : after.boxes.get(key.slice(2) as SectionId)) as Rect;
  const rectBefore = (key: string): Rect | undefined =>
    key.startsWith("c:")
      ? before.cards.get(key.slice(2) as NoteId)
      : before.boxes.get(key.slice(2) as SectionId);
  const pathOf = (key: string): Rect => {
    const from = rectBefore(key);
    const to = rectNow(key);
    return from === undefined ? to : (enclosing([from, to]) as Rect);
  };
  const why = (thing: Thing): boolean => {
    const ownerBefore = thing.owner === null ? undefined : before.boxes.get(thing.owner);
    const ownerAfter = thing.owner === null ? undefined : after.boxes.get(thing.owner);
    if (
      thing.owner !== null &&
      reached.has(`b:${thing.owner}`) &&
      ownerBefore !== undefined &&
      ownerAfter !== undefined &&
      moved(ownerBefore, ownerAfter)
    ) {
      return true;
    }
    const mine = ancestors(after, thing.box ?? thing.owner);
    for (const key of reached) {
      if (key === thing.key) {
        continue;
      }
      const within = ancestors(after, sectionOfKey(key));
      if (thing.box !== null && within.has(thing.box)) {
        return true;
      }
      if (key.startsWith("b:") && mine.has(key.slice(2) as SectionId)) {
        continue;
      }
      if (seenHit(thing.before, pathOf(key))) {
        return true;
      }
    }
    return false;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const thing of things) {
      if (
        reached.has(thing.key) ||
        !(moved(thing.before, thing.after) || resized(thing.before, thing.after))
      ) {
        continue;
      }
      if (why(thing)) {
        reached.add(thing.key);
        changed = true;
      }
    }
  }
  return things
    .filter((thing) => !reached.has(thing.key) && moved(thing.before, thing.after))
    .map(
      (thing) =>
        `${thing.key} moved from ${thing.before.x},${thing.before.y} to ${thing.after.x},${thing.after.y}`,
    );
}

export function differences(a: Drawn, b: Drawn): string[] {
  const out: string[] = [];
  for (const [id, rect] of a.cards) {
    const other = b.cards.get(id);
    if (other === undefined || moved(rect, other)) {
      out.push(`card ${id} drawn elsewhere`);
    }
  }
  for (const [id, rect] of a.boxes) {
    const other = b.boxes.get(id);
    if (other === undefined || moved(rect, other) || resized(rect, other)) {
      out.push(`box ${id} drawn elsewhere`);
    }
  }
  return out;
}

export type Report = Map<string, string[]>;

export function walkRandomBoards(rounds: number, sizes: Sizes): Report {
  const report: Report = new Map();
  const record = (step: string, seed: number, found: readonly string[]) => {
    for (const fault of found) {
      const list = report.get(step) ?? [];
      list.push(`seed ${seed}: ${fault}`);
      report.set(step, list);
    }
  };
  for (let round = 1; round <= rounds; round += 1) {
    const dice = new Dice(round * SEED_STRIDE);
    const sectionCount = 1 + dice.below(sizes.sections);
    const noteCount = 1 + dice.below(sizes.notes);
    const roots: Grown[] = [];
    const all: { entry: Grown; depth: number }[] = [];
    for (let i = 0; i < sectionCount; i += 1) {
      const entry: Grown = { id: dice.id("s"), children: [] };
      const parents = all.filter((candidate) => candidate.depth < DEPTH - 1);
      if (parents.length > 0 && dice.next() < NESTED_SHARE) {
        const parent = dice.pick(parents);
        parent.entry.children.push(entry);
        all.push({ entry, depth: parent.depth + 1 });
      } else {
        roots.push(entry);
        all.push({ entry, depth: 0 });
      }
    }
    const ids = all.map((candidate) => sectionId(candidate.entry.id));
    const notes = [];
    const heights = new Map<NoteId, number>();
    for (let i = 0; i < noteCount; i += 1) {
      const id = dice.id("n");
      const at = dice.next() < LOOSE_SHARE || ids.length === 0 ? null : dice.pick(ids);
      notes.push(note(id, id, at));
      heights.set(noteId(id), dice.height() + (dice.next() < sizes.tall ? TALL_EXTRA : 0));
    }
    const session = new Session(board(toNodes(roots), notes), heights);
    const opened = session.draw();
    record("opened", round, faults(opened));
    const first = dice.pick(notes).id;
    const at = opened.cards.get(first) as Rect;
    const to = { x: at.x + 6, y: at.y + 10 };
    session.drop(first, to);
    const dropped = session.draw();
    record("a drop", round, [...faults(dropped), ...needless(opened, dropped, new Set([first]))]);
    const landed = dropped.cards.get(first) as Rect;
    if (moved(landed, { ...landed, ...to })) {
      record("a drop", round, [`${first} is not where it was let go`]);
    }
    session.storeAll();
    record("a drop", round, differences(dropped, session.draw()));
    const grown = dice.pick(notes).id;
    const height = heights.get(grown) as number;
    const beforeGrowth = session.draw();
    session.heights.set(grown, height + GROWTH);
    const afterGrowth = session.draw();
    record("a card grown", round, [
      ...faults(afterGrowth),
      ...needless(beforeGrowth, afterGrowth, new Set([grown])),
      ...(moved(beforeGrowth.cards.get(grown) as Rect, afterGrowth.cards.get(grown) as Rect)
        ? [`${grown} jumped as it grew`]
        : []),
    ]);
    session.heights.set(grown, height);
    record("a card grown", round, differences(beforeGrowth, session.draw()));
    session.heights.set(grown, Math.max(HEIGHT_BASE, height - SHRINK));
    const afterShrink = session.draw();
    record("a card shrunk", round, [
      ...faults(afterShrink),
      ...differences(beforeGrowth, afterShrink),
    ]);
    session.heights.set(grown, height);
    const beforeAdds = session.draw();
    const added = [];
    for (let i = 0, count = 1 + dice.below(sizes.added); i < count; i += 1) {
      const id = noteId(dice.id("n"));
      const height = dice.height();
      added.push({
        id,
        height,
        section: dice.next() < ADDED_LOOSE_SHARE || ids.length === 0 ? null : dice.pick(ids),
      });
    }
    session.add(added);
    const afterAdds = session.draw();
    record("notes added", round, [
      ...faults(afterAdds),
      ...needless(beforeAdds, afterAdds, new Set()),
    ]);
    const nudged = dice.pick(notes).id;
    const nudgedAt = afterAdds.cards.get(nudged) as Rect;
    session.drop(nudged, { x: nudgedAt.x, y: nudgedAt.y + 1 });
    const afterNudge = session.draw();
    record("a nudge", round, [
      ...faults(afterNudge),
      ...needless(afterAdds, afterNudge, new Set([nudged])),
    ]);
    session.storeAll();
    record("a nudge", round, differences(afterNudge, session.draw()));
    const beforeMove = session.draw();
    if (ids.length > 1) {
      const mover = dice.pick(notes).id;
      const now = beforeMove.sectionOf.get(mover) ?? null;
      session.move(mover, dice.pick(ids.filter((id) => id !== now)));
      const afterMove = session.draw();
      record("a note moved to another section", round, [
        ...faults(afterMove),
        ...needless(beforeMove, afterMove, new Set([mover])),
      ]);
    }
    const longer = dice.pick(notes).id;
    const typedInto = dice.pick(notes).id;
    session.heights.set(longer, (session.heights.get(longer) as number) + GROWTH);
    const beforeSecond = session.draw();
    session.heights.set(typedInto, (session.heights.get(typedInto) as number) + GROWTH);
    const afterSecond = session.draw();
    record("a second card grown", round, [
      ...faults(afterSecond),
      ...(moved(beforeSecond.cards.get(typedInto) as Rect, afterSecond.cards.get(typedInto) as Rect)
        ? [`${typedInto} jumped as it grew`]
        : []),
    ]);
    const letGo = (step: string, id: NoteId, to: { x: number; y: number }) => {
      session.drop(id, to);
      const after = session.draw();
      const landed = after.cards.get(id) as Rect;
      record(step, round, [
        ...faults(after),
        ...(moved(landed, { ...landed, ...to }) ? [`${id} is not where it was let go`] : []),
      ]);
    };
    const boxes = [...session.draw().boxes.values()];
    if (boxes.length > 0) {
      const box = dice.pick(boxes);
      letGo("a drop at the edge of a box", dice.pick(notes).id, {
        x: box.x + dice.below(Math.max(1, box.width)) - CARD_WIDTH / 2,
        y: box.y + dice.below(Math.max(1, box.height)) - EDGE_REACH,
      });
    }
    if (notes.length > 1) {
      const onto = dice.pick(notes).id;
      const under = session.draw().cards.get(onto) as Rect;
      letGo("a drop onto another card", dice.pick(notes.filter((card) => card.id !== onto)).id, {
        x: under.x + dice.below(2 * ONTO_REACH.x) - ONTO_REACH.x,
        y: under.y + dice.below(2 * ONTO_REACH.y) - ONTO_REACH.y,
      });
    }
    if (notes.length > 1) {
      const one = dice.pick(notes).id;
      const other = dice.pick(notes.filter((card) => card.id !== one)).id;
      const stood = session.draw();
      const [dx, dy] = dice.pick(DRAGS);
      const landings = [one, other].map((id) => {
        const from = stood.cards.get(id) as Rect;
        return { id, to: { x: from.x + dx, y: from.y + dy } };
      });
      session.dropAll(landings);
      const after = session.draw();
      const bothStayed = landings.every(
        ({ id }) => after.sectionOf.get(id) === stood.sectionOf.get(id),
      );
      record("two cards dragged together", round, [
        ...faults(after),
        ...landings.flatMap(({ id, to }) => {
          const landed = after.cards.get(id) as Rect;
          return bothStayed && moved(landed, { ...landed, ...to })
            ? [`${id} is not where it was let go`]
            : [];
        }),
      ]);
    }
    for (const [dx, dy] of NUDGES) {
      const pushed = dice.pick(notes).id;
      const from = session.draw().cards.get(pushed) as Rect;
      letGo("a nudge to each side", pushed, { x: from.x + dx, y: from.y + dy });
    }
    const last = session.draw();
    const again = new Session(
      storedAsDrawn(session.snapshot, arrange(session.snapshot, session.heights)),
      session.heights,
    );
    record("drawn again from what it stores", round, differences(last, again.draw()));
  }
  return report;
}
