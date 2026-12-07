import { describe, expect, it } from "vitest";
import type { Chord, Situation } from "./chords";
import { matches, parseKeys, pressOf } from "./chords";
import {
  applies,
  COMMANDS,
  chordsOf,
  commandById,
  findCommand,
  SHORTCUT_LIST,
  shortcutRow,
} from "./commands";

function* situations(): Generator<Situation> {
  const flags = [
    "overlay",
    "typing",
    "fullScreen",
    "cardOpen",
    "onButton",
    "composing",
    "handled",
    "versions",
  ] as const;
  for (let bits = 0; bits < 1 << flags.length; bits++) {
    for (const selected of [0, 1, 2]) {
      const situation = { selected } as Situation;
      for (const [index, flag] of flags.entries()) situation[flag] = !!(bits & (1 << index));
      yield situation;
    }
  }
}

function chordOf(keys: string): Chord {
  const [chord] = parseKeys(keys);
  if (!chord) throw new Error(`no chord in ${keys}`);
  return chord;
}

const keyed = COMMANDS.filter((command) => command.run);
const describeSituation = (situation: Situation) => JSON.stringify(situation);

describe("reading keys as shown", () => {
  it("reads modifiers, names and places", () => {
    expect(parseKeys("⇧⌘Z")).toEqual([
      { key: "z", mod: true, ctrl: false, alt: false, shift: true },
    ]);
    expect(parseKeys("⌥S")).toEqual([
      { code: "KeyS", mod: false, ctrl: false, alt: true, shift: false },
    ]);
    expect(parseKeys("⇧1")).toEqual([
      { code: "Digit1", mod: false, ctrl: false, alt: false, shift: true },
    ]);
    expect(parseKeys("⌘\\")).toEqual([
      { code: "Backslash", mod: true, ctrl: false, alt: false, shift: false },
    ]);
    expect(parseKeys("⌃⌘↓")).toEqual([
      { key: "ArrowDown", mod: true, ctrl: true, alt: false, shift: false },
    ]);
    expect(chordOf("Esc").key).toBe("Escape");
    expect(chordOf("⌫").key).toBe("Backspace");
    expect(parseKeys("⌘Enter")).toEqual([
      { key: "Enter", mod: true, ctrl: false, alt: false, shift: false },
    ]);
    expect(parseKeys("⌘1–9").map((chord) => chord.key)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
    ]);
  });

  it("refuses what it cannot read", () => {
    expect(() => parseKeys("⌘click")).toThrow();
    expect(() => parseKeys("⌃A")).toThrow();
  });

  it("matches the modifiers exactly, with Ctrl as ⌘ and ⌃⌘ apart", () => {
    const undo = chordOf("⌘Z");
    const press = {
      key: "z",
      code: "KeyZ",
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    };
    expect(matches(undo, press)).toBe(true);
    expect(matches(undo, { ...press, metaKey: false, ctrlKey: true })).toBe(true);
    expect(matches(undo, { ...press, shiftKey: true, key: "Z" })).toBe(false);
    expect(matches(undo, { ...press, shiftKey: true, key: "Z" }, true)).toBe(true);
    expect(matches(undo, { ...press, ctrlKey: true })).toBe(false);
    const next = chordOf("⌃⌘↓");
    const down = {
      key: "ArrowDown",
      code: "ArrowDown",
      metaKey: true,
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
    };
    expect(matches(next, down)).toBe(true);
    expect(matches(chordOf("⌘↓"), down)).toBe(false);
  });
});

describe("the command table", () => {
  it("has each id once", () => {
    const ids = COMMANDS.map((command) => command.id);
    expect(ids.length).toBe(new Set(ids).size);
  });

  it("reads every key it has, shown or not", () => {
    for (const command of COMMANDS.filter((command) => command.scope !== "editor"))
      expect(() => chordsOf(command), command.id).not.toThrow();
  });

  it("never binds a key to two commands that could both run", () => {
    const clashes: string[] = [];
    for (const situation of situations()) {
      for (const command of keyed) {
        for (const chord of chordsOf(command)) {
          const press = pressOf(chord);
          const also = keyed.filter(
            (other) =>
              other !== command &&
              chordsOf(other).some((theirs) => matches(theirs, press, other.anyShift)) &&
              applies(other, situation),
          );
          if (also.length && applies(command, situation))
            clashes.push(
              `${command.id} and ${also.map((other) => other.id).join(", ")} in ${describeSituation(situation)}`,
            );
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it("runs, for every key it shows, the command it is shown for", () => {
    const unreachable: string[] = [];
    for (const command of keyed) {
      for (const chord of chordsOf(command)) {
        const press = pressOf(chord);
        const somewhere = [...situations()].some(
          (situation) => applies(command, situation) && findCommand(press, situation) === command,
        );
        if (!somewhere) unreachable.push(`${command.id}: ${JSON.stringify(chord)}`);
      }
    }
    expect(unreachable).toEqual([]);
  });

  it("keeps writing keys for the editor: no window command runs while typing but those that say so", () => {
    const typing = {
      overlay: false,
      typing: true,
      fullScreen: false,
      cardOpen: true,
      selected: 1,
      onButton: false,
      composing: false,
      handled: false,
    };
    const running = keyed
      .filter((command) => applies(command, typing))
      .map((command) => command.scope);
    expect(running.every((scope) => scope === "global" || scope === "typing-ok")).toBe(true);
    for (const key of ["Enter", "⌫", "T", "Esc", "⌘Z", "⌘A"])
      expect(findCommand(pressOf(chordOf(key)), typing), key).toBeNull();
  });

  it("rests the canvas keys while a note fills the window, but undo and Escape", () => {
    const full = {
      overlay: false,
      typing: false,
      fullScreen: true,
      cardOpen: true,
      selected: 1,
      onButton: false,
      composing: false,
      handled: false,
    };
    const find = (key: string) => findCommand(pressOf(chordOf(key)), full)?.id ?? null;
    expect([find("⌘Z"), find("⇧⌘Z"), find("Esc"), find("T"), find("Enter")]).toEqual([
      "undo",
      "redo",
      "leave-full-screen",
      null,
      null,
    ]);
  });

  it("lets the editor keep ⌘K for a link once it has made one", () => {
    const writing = {
      overlay: false,
      typing: true,
      fullScreen: false,
      cardOpen: true,
      selected: 0,
      onButton: false,
      composing: false,
      handled: true,
    };
    expect(findCommand(pressOf(chordOf("⌘K")), writing)).toBeNull();
    expect(findCommand(pressOf(chordOf("⌘P")), writing)?.id).toBe("palette-anywhere");
  });

  it("moves selected notes on with ⌘Enter, and keeps plain Enter for writing in one", () => {
    const on = (selected: number) => ({
      overlay: false,
      typing: false,
      fullScreen: false,
      cardOpen: false,
      selected,
      onButton: false,
      composing: false,
      handled: false,
    });
    const find = (key: string, selected: number) =>
      findCommand(pressOf(chordOf(key)), on(selected))?.id ?? null;
    expect([find("⌘Enter", 1), find("⌘Enter", 2), find("Enter", 1), find("⌘Enter", 0)]).toEqual([
      "move-next",
      "move-next",
      "edit",
      null,
    ]);
    expect(findCommand(pressOf(chordOf("⌘Enter")), { ...on(1), typing: true })).toBeNull();
  });
});

describe("the list of keys", () => {
  const listed = SHORTCUT_LIST.flatMap(({ rows }) =>
    rows.flatMap((row) => (typeof row === "string" ? [row] : row.ids)),
  );

  it("names only commands the table has", () => {
    for (const id of listed) expect(() => commandById(id)).not.toThrow();
  });

  it("lists every command that has a key, but the second Escape", () => {
    const missing = COMMANDS.filter(
      (command) => (command.keys || command.how) && !listed.includes(command.id),
    ).map((command) => command.id);
    expect(missing).toEqual(["leave-full-screen"]);
  });

  it("shows the keys of the table", () => {
    expect(shortcutRow("duplicate")).toEqual({ label: "Duplicate", keys: "⌘D", how: null });
    expect(shortcutRow({ label: "Undo and redo", ids: ["undo", "redo"] })).toEqual({
      label: "Undo and redo",
      keys: "⌘Z ⇧⌘Z",
      how: null,
    });
    expect(shortcutRow("nudge")).toEqual({ label: "Nudge", keys: null, how: "⌥-arrows" });
  });
});
