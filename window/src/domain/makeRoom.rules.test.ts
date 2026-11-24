import { describe, expect, it } from "vitest";
import { noteId, sectionId } from "./boards.fixture";
import type { Rect } from "./geometry";
import { arrange, CARD_GAP } from "./makeRoom";
import {
  heightsOf,
  laidOut,
  type Picture,
  type Plan,
  pictureOf,
  planned,
  storedAsDrawn,
} from "./makeRoom.fixture";
import {
  differences,
  faults,
  LARGE,
  needless,
  Session,
  SMALL,
  walkRandomBoards,
} from "./makeRoom.random.fixture";

const RANDOM_ROUNDS = 400;
const PARAGRAPH = 34;

type Given = {
  readonly cards: Readonly<Record<string, readonly [number, number]>>;
  readonly boxes: readonly string[];
};

type Pinned = {
  readonly name: string;
  readonly plan: Plan;
  readonly pinned?: readonly string[];
  readonly drawn: Picture;
  readonly given: Given;
};

const NOTHING_GIVEN: Given = { cards: {}, boxes: [] };

const COLUMN: Plan = {
  sections: { beds: {} },
  notes: { a: "beds", b: "beds", c: "beds" },
  cards: { a: [60, 64, "beds"], b: [60, 176, "beds"], c: [60, 288, "beds"] },
  boxes: { beds: [40, 44, 276, 364] },
  heights: { a: 100, b: 100, c: 100 },
};

const PINNED: readonly Pinned[] = [
  {
    name: "a board with nothing stored gets a column per section and a place right of everything",
    plan: {
      sections: { beds: {}, harvest: {} },
      notes: { a: "beds", b: "beds", c: "harvest", l: null },
      heights: { a: 100, b: 100, c: 100, l: 100 },
    },
    drawn: {
      cards: { a: [60, 64], b: [60, 176], c: [384, 64], l: [780, 44] },
      boxes: { beds: [40, 44, 276, 252], harvest: [364, 44, 276, 140] },
    },
    given: {
      cards: { a: [60, 64], b: [60, 176], c: [384, 64], l: [780, 44] },
      boxes: ["beds", "harvest"],
    },
  },
  {
    name: "a card that grows pushes the cards below it down",
    plan: { ...COLUMN, heights: { a: 300, b: 100, c: 100 } },
    drawn: {
      cards: { a: [60, 64], b: [60, 376], c: [60, 488] },
      boxes: { beds: [40, 44, 276, 564] },
    },
    given: NOTHING_GIVEN,
  },
  {
    name: "a card back at its height leaves the cards below at their stored places",
    plan: COLUMN,
    drawn: {
      cards: { a: [60, 64], b: [60, 176], c: [60, 288] },
      boxes: { beds: [40, 44, 276, 364] },
    },
    given: NOTHING_GIVEN,
  },
  {
    name: "a note arriving in a full section starts a column and the box pushes loose cards right",
    plan: {
      sections: { inbox: {} },
      notes: {
        i1: "inbox",
        i2: "inbox",
        i3: "inbox",
        i4: "inbox",
        i5: "inbox",
        i6: "inbox",
        l1: null,
        l2: null,
        n9: "inbox",
      },
      cards: {
        i1: [60, 65, "inbox"],
        i2: [60, 226, "inbox"],
        i3: [60, 388, "inbox"],
        i4: [60, 550, "inbox"],
        i5: [60, 712, "inbox"],
        i6: [60, 874, "inbox"],
        l1: [364, 44, null],
        l2: [364, 276, null],
      },
      boxes: { inbox: [40, 44, 276, 1000] },
      heights: { i1: 150, i2: 150, i3: 150, i4: 150, i5: 150, i6: 150, l1: 220, l2: 100, n9: 100 },
    },
    drawn: {
      cards: {
        i1: [60, 65],
        i2: [60, 226],
        i3: [60, 388],
        i4: [60, 550],
        i5: [60, 712],
        i6: [60, 874],
        l1: [592, 44],
        l2: [592, 276],
        n9: [316, 64],
      },
      boxes: { inbox: [40, 44, 532, 1000] },
    },
    given: { cards: { n9: [316, 64] }, boxes: [] },
  },
  {
    name: "a note moved to another section by another program gets a place there and nothing else moves",
    plan: {
      sections: { beds: {}, harvest: {} },
      notes: { a: "beds", b: "harvest", c: "harvest" },
      cards: { a: [60, 64, "beds"], b: [60, 176, "beds"], c: [384, 64, "harvest"] },
      boxes: { beds: [40, 44, 276, 252], harvest: [364, 44, 276, 140] },
      heights: { a: 100, b: 100, c: 100 },
    },
    drawn: {
      cards: { a: [60, 64], b: [384, 176], c: [384, 64] },
      boxes: { beds: [40, 44, 276, 252], harvest: [364, 44, 276, 252] },
    },
    given: { cards: { b: [384, 176] }, boxes: [] },
  },
  {
    name: "a card dropped over another stays where it was let go and pushes the other down",
    plan: {
      ...COLUMN,
      cards: { a: [60, 64, "beds"], b: [60, 176, "beds"], c: [60, 114, "beds"] },
    },
    pinned: ["c"],
    drawn: {
      cards: { a: [60, 226], b: [60, 338], c: [60, 114] },
      boxes: { beds: [40, 44, 276, 414] },
    },
    given: NOTHING_GIVEN,
  },
  {
    name: "notes arriving in nested sections grow every box around them and land in their own",
    plan: {
      sections: { A: { B: { C: {} } } },
      notes: { c1: "C", a1: "A", b1: "B" },
      cards: { c1: [100, 65, "C"] },
      boxes: { A: [40, 44, 356, 181], B: [60, 44, 316, 161], C: [80, 44, 276, 141] },
      heights: { c1: 100, a1: 100, b1: 100 },
    },
    drawn: {
      cards: { c1: [100, 65], a1: [60, 329], b1: [80, 197] },
      boxes: { A: [40, 44, 356, 405], B: [60, 44, 316, 273], C: [80, 44, 276, 141] },
    },
    given: { cards: { a1: [60, 217], b1: [80, 197] }, boxes: [] },
  },
  {
    name: "a tall card beside a nested section grows its box and nothing jumps",
    plan: {
      sections: { beds: { raised: {} } },
      notes: { p: "beds", t: "raised" },
      cards: { p: [60, 64, "beds"], t: [336, 65, "raised"] },
      boxes: { beds: [40, 44, 572, 161], raised: [316, 44, 276, 141] },
      heights: { p: 400, t: 100 },
    },
    drawn: {
      cards: { p: [60, 64], t: [336, 65] },
      boxes: { beds: [40, 44, 572, 440], raised: [316, 44, 276, 141] },
    },
    given: NOTHING_GIVEN,
  },
];

describe("the layout of a board", () => {
  it.each(PINNED)("$name", ({ plan, pinned, drawn, given }) => {
    const result = laidOut(plan, pinned);
    expect(pictureOf(result)).toEqual(drawn);
    expect({
      cards: Object.fromEntries(
        result.given.cards.map((card) => [card.note, [card.to?.x, card.to?.y]]),
      ),
      boxes: result.given.sections.map((frame) => frame.section),
    }).toEqual(given);
  });

  it.each(PINNED)("draws $name again the same once it is stored as drawn", ({ plan, pinned }) => {
    const snapshot = planned(plan);
    const heights = heightsOf(plan);
    const first = arrange(snapshot, heights, new Set(pinned?.map(noteId)));
    const again = arrange(storedAsDrawn(snapshot, first), heights);
    expect(pictureOf(again)).toEqual(pictureOf(first));
    expect(again.given).toEqual({ cards: [], sections: [] });
  });
});

describe("the layout over random boards", () => {
  it.each([
    ["large boards", LARGE],
    ["small boards", SMALL],
  ] as const)("draws %s without a fault after every change", (_, sizes) => {
    expect(Object.fromEntries(walkRandomBoards(RANDOM_ROUNDS, sizes))).toEqual({});
  });
});

const INBOX: Plan = PINNED[3]?.plan as Plan;

function sessionOf(plan: Plan): Session {
  return new Session(planned(plan), heightsOf(plan));
}

describe("the cases that broke drawing a stored board, by number", () => {
  it("1: a note added to a full section beside loose cards takes nothing in, and a nudge after moves nothing else", () => {
    const { n9: _, ...notes } = INBOX.notes;
    const session = sessionOf({ ...INBOX, notes });
    const before = session.draw();
    session.add([{ id: noteId("n9"), section: sectionId("inbox"), height: 100 }]);
    const added = session.draw();
    expect(faults(added)).toEqual([]);
    expect(added.cards.get(noteId("n9"))).toMatchObject({ x: 316, y: 64 });
    expect(added.cards.get(noteId("l1"))).toMatchObject({ x: 592, y: 44 });
    expect(added.cards.get(noteId("l2"))).toMatchObject({ x: 592, y: 276 });
    expect(needless(before, added, new Set())).toEqual([]);
    const i2 = added.cards.get(noteId("i2")) as Rect;
    session.drop(noteId("i2"), { x: i2.x, y: i2.y + 1 });
    const nudged = session.draw();
    expect(differences(added, nudged)).toEqual([`card ${noteId("i2")} drawn elsewhere`]);
    expect(faults(nudged)).toEqual([]);
  });

  it("2: typing nine paragraphs into the first card of a column moves the cards below and never that card", () => {
    const session = sessionOf({
      sections: { beds: { raised: {} } },
      notes: { t: "raised", a: "beds", b: "beds", c: "beds" },
      cards: {
        t: [336, 65, "raised"],
        a: [60, 64, "beds"],
        b: [60, 176, "beds"],
        c: [60, 288, "beds"],
      },
      boxes: { beds: [40, 44, 572, 364], raised: [316, 44, 276, 141] },
      heights: { t: 100, a: 100, b: 100, c: 100 },
    });
    for (let paragraph = 1; paragraph <= 9; paragraph += 1) {
      session.heights.set(noteId("a"), 100 + PARAGRAPH * paragraph);
      const drawn = session.draw();
      expect(faults(drawn)).toEqual([]);
      expect(drawn.cards.get(noteId("a"))).toMatchObject({ x: 60, y: 64 });
      expect(drawn.cards.get(noteId("b"))).toMatchObject({ x: 60, y: 176 + PARAGRAPH * paragraph });
      expect(drawn.cards.get(noteId("c"))).toMatchObject({ x: 60, y: 288 + PARAGRAPH * paragraph });
    }
  });

  it("3: a long card pushes the cards below it, also when it grew while no window was open, and gives the room back", () => {
    const plan: Plan = {
      sections: { beds: {} },
      notes: { first: "beds", second: "beds", third: "beds" },
      cards: { first: [60, 64, "beds"], second: [60, 176, "beds"], third: [60, 289, "beds"] },
      boxes: { beds: [40, 44, 276, 365] },
      heights: { first: 400, second: 100, third: 100 },
    };
    const long = laidOut(plan);
    expect(pictureOf(long).cards).toEqual({ first: [60, 64], second: [60, 476], third: [60, 588] });
    const back = laidOut({ ...plan, heights: { ...plan.heights, first: 100 } });
    expect(pictureOf(back).cards).toEqual({ first: [60, 64], second: [60, 176], third: [60, 289] });
  });
});

const STAGGERED: Plan = {
  sections: {},
  notes: { alpha: null, middle: null, beta: null },
  cards: { alpha: [40, 44, null], middle: [240, 124, null], beta: [290, 204, null] },
  heights: { alpha: 60, middle: 60, beta: 60 },
};

describe("a card that grows", () => {
  it("keeps its place below a card that was pushed past it", () => {
    const long = laidOut({ ...STAGGERED, heights: { alpha: 220, middle: 60, beta: 60 } });
    expect(pictureOf(long).cards).toMatchObject({ alpha: [40, 44], middle: [240, 276] });
    const opened = laidOut({ ...STAGGERED, heights: { alpha: 220, middle: 60, beta: 100 } });
    expect(pictureOf(opened).cards.beta).toEqual(pictureOf(long).cards.beta);
    expect(pictureOf(opened).cards.middle).toEqual(pictureOf(long).cards.middle);
  });

  it("gives the room back to every card it pushed, also to one pushed along", () => {
    const back = laidOut(STAGGERED);
    expect(pictureOf(back).cards).toEqual({
      alpha: [40, 44],
      middle: [240, 124],
      beta: [290, 204],
    });
  });

  it("moves no card beside it that stands clear of it, also after both were pushed to the right", () => {
    const widened: Plan = {
      sections: { beds: {} },
      notes: { wide: "beds", near: null, far: null, below: null },
      cards: {
        wide: [200, 64, "beds"],
        near: [336, 44, null],
        far: [600, 44, null],
        below: [336, 160, null],
      },
      boxes: { beds: [40, 44, 276, 300] },
      heights: { wide: 100, near: 100, far: 200, below: 100 },
    };
    const before = pictureOf(laidOut(widened)).cards;
    expect(before).toMatchObject({ near: [476, 44], far: [732, 44], below: [476, 160] });
    const grown = laidOut({ ...widened, heights: { ...widened.heights, far: 300 } });
    expect(pictureOf(grown).cards).toEqual(before);
  });

  it("keeps the cards of a column in their order however far the first one grows", () => {
    for (let grown = 0; grown <= 400; grown += 1) {
      const drawn = laidOut({ ...COLUMN, heights: { a: 100 + grown, b: 100, c: 100 } });
      const pushed = grown > CARD_GAP ? grown : 0;
      const { a, b, c } = pictureOf(drawn).cards as Record<string, readonly [number, number]>;
      expect([a, b, c]).toEqual([
        [60, 64],
        [60, 176 + pushed],
        [60, 288 + pushed],
      ]);
    }
  });
});

const NEIGHBOURS: Plan = {
  sections: { beds: {}, harvest: {} },
  notes: { plants: "beds", peas: "harvest" },
  cards: { plants: [60, 64, "beds"], peas: [356, 64, "harvest"] },
  boxes: { beds: [40, 44, 276, 140], harvest: [336, 44, 276, 140] },
  heights: { plants: 100, peas: 100 },
};

describe("a card that was let go", () => {
  it("stays where it was let go when its section has to grow into a neighbour", () => {
    const dropped = laidOut(
      { ...NEIGHBOURS, cards: { ...NEIGHBOURS.cards, peas: [296, 64, "harvest"] } },
      ["peas"],
    );
    expect(pictureOf(dropped).cards.peas).toEqual([296, 64]);
  });

  it("stays where it was let go beside a card of the next section let go with it", () => {
    const dropped = laidOut(
      {
        ...NEIGHBOURS,
        cards: { plants: [0, 64, "beds"], peas: [296, 64, "harvest"] },
      },
      ["plants", "peas"],
    );
    expect(pictureOf(dropped).cards).toEqual({ plants: [0, 64], peas: [296, 64] });
    const session = sessionOf(NEIGHBOURS);
    session.dropAll([
      { id: noteId("plants"), to: { x: 0, y: 64 } },
      { id: noteId("peas"), to: { x: 296, y: 64 } },
    ]);
    expect(faults(session.draw())).toEqual([]);
  });

  it("moves left with every nudge to the left at the edge of its section", () => {
    const session = sessionOf(NEIGHBOURS);
    const peas = noteId("peas");
    for (let nudges = 1; nudges <= 8; nudges += 1) {
      const at = session.draw().cards.get(peas) as Rect;
      session.drop(peas, { x: at.x - 10, y: at.y });
      const drawn = session.draw();
      expect(drawn.cards.get(peas)).toMatchObject({ x: 356 - 10 * nudges, y: 64 });
      expect(faults(drawn)).toEqual([]);
    }
  });
});

describe("a board whose entries do not say their section", () => {
  it("keeps every card at its place while the point below its top lies in its own section", () => {
    const snapshot = planned({
      sections: { beds: { raised: {} }, harvest: {} },
      notes: { tall: "beds", nested: "raised", peas: "harvest", seeds: null },
      boxes: {
        beds: [40, 44, 572, 200],
        raised: [316, 44, 276, 141],
        harvest: [660, 44, 276, 140],
      },
      heights: { tall: 600, nested: 100, peas: 100, seeds: 100 },
    });
    const entries = {
      tall: [60, 64],
      nested: [336, 65],
      peas: [680, 64],
      seeds: [1100, 44],
    } as const;
    const unrecorded = {
      ...snapshot,
      canvas: {
        ...snapshot.canvas,
        cards: Object.entries(entries).map(([id, [x, y]]) => ({
          note: noteId(id),
          x,
          y,
          section: { type: "unrecorded" } as const,
        })),
      },
    };
    const drawn = arrange(
      unrecorded,
      heightsOf({
        sections: {},
        notes: {},
        heights: { tall: 600, nested: 100, peas: 100, seeds: 100 },
      }),
    );
    expect(pictureOf(drawn).cards).toEqual(entries);
    expect(drawn.given.cards).toEqual([]);
  });
});

describe("a section without a stored box", () => {
  it("goes under the content of its parent and moves nothing that is there", () => {
    const result = laidOut({
      sections: { beds: { raised: {} } },
      notes: { a: "beds" },
      cards: { a: [60, 64, "beds"] },
      boxes: { beds: [40, 44, 276, 140] },
      heights: { a: 100 },
    });
    expect(pictureOf(result)).toEqual({
      cards: { a: [60, 64] },
      boxes: { beds: [40, 44, 316, 272], raised: [60, 176, 276, 120] },
    });
    expect(result.given.sections).toEqual([
      { section: sectionId("raised"), from: null, to: { x: 60, y: 176, w: 276, h: 120 } },
    ]);
  });
});

describe("a card dropped across the left edge of a section beside another", () => {
  it("grows that section to the left and moves its neighbour left, never below it", () => {
    const result = laidOut(
      {
        sections: { beds: {}, harvest: {} },
        notes: { a: "beds", p: "harvest", c: "harvest" },
        cards: { a: [60, 64, "beds"], p: [384, 64, "harvest"], c: [362, 100, "harvest"] },
        boxes: { beds: [40, 44, 316, 331], harvest: [364, 44, 276, 140] },
        heights: { a: 100, p: 100, c: 80 },
      },
      ["c"],
    );
    const picture = pictureOf(result);
    expect(picture.cards.c).toEqual([362, 100]);
    expect(picture.boxes.harvest).toEqual([342, 44, 298, 268]);
    expect(picture.boxes.beds).toEqual([6, 44, 316, 331]);
  });
});

describe("loose notes without a place", () => {
  it("go in a column right of everything and start another past the cap", () => {
    const ids = Array.from({ length: 10 }, (_, index) => `l${index}`);
    const result = laidOut({
      sections: {},
      notes: Object.fromEntries(ids.map((id) => [id, null])),
      heights: Object.fromEntries(ids.map((id) => [id, 100])),
    });
    expect(pictureOf(result).cards).toEqual({
      l0: [40, 44],
      l1: [40, 156],
      l2: [40, 268],
      l3: [40, 380],
      l4: [40, 492],
      l5: [40, 604],
      l6: [40, 716],
      l7: [296, 44],
      l8: [296, 156],
      l9: [296, 268],
    });
  });
});
