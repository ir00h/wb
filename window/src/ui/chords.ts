export interface Chord {
  key?: string;
  code?: string;
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

export type Press = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

export type Scope = "global" | "typing-ok" | "canvas" | "pointer" | "editor";

export interface Situation {
  overlay: boolean;
  typing: boolean;
  fullScreen: boolean;
  cardOpen: boolean;
  selected: number;
  onButton: boolean;
  composing: boolean;
  handled: boolean;
  versions?: boolean;
}

const ARROWS: Record<string, string> = {
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "←": "ArrowLeft",
  "→": "ArrowRight",
};
const NAMED: Record<string, string> = {
  Enter: "Enter",
  Esc: "Escape",
  Tab: "Tab",
  Space: " ",
  "⌫": "Backspace",
  "⌦": "Delete",
  ...ARROWS,
};
const PLACES: Record<string, string> = {
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
};

export function parseKeys(shown: string): Chord[] {
  const match = /^([⌃⌥⇧⌘]*)(.+)$/u.exec(shown);
  if (!match) throw new Error(`Cannot read the key "${shown}"`);
  const [, modifiers = "", rest = ""] = match;
  const held = {
    mod: modifiers.includes("⌘"),
    ctrl: modifiers.includes("⌃"),
    alt: modifiers.includes("⌥"),
    shift: modifiers.includes("⇧"),
  };
  if (held.ctrl && !held.mod) throw new Error(`⌃ is only read together with ⌘: "${shown}"`);
  const range = /^(\d)–(\d)$/.exec(rest);
  if (range) {
    const chords: Chord[] = [];
    for (let digit = Number(range[1]); digit <= Number(range[2]); digit++)
      chords.push(...parseKeys(`${modifiers}${digit}`));
    return chords;
  }
  const named = NAMED[rest];
  if (named) return [{ key: named, ...held }];
  const place = PLACES[rest];
  if (place) return [{ code: place, ...held }];
  if (/^[A-Z]$/.test(rest))
    return [held.alt ? { code: `Key${rest}`, ...held } : { key: rest.toLowerCase(), ...held }];
  if (/^\d$/.test(rest))
    return [held.alt || held.shift ? { code: `Digit${rest}`, ...held } : { key: rest, ...held }];
  if ([...rest].length === 1 && !/[a-z]/.test(rest)) return [{ key: rest, ...held }];
  throw new Error(`Cannot read the key "${shown}"`);
}

export function matches(chord: Chord, press: Press, anyShift = false): boolean {
  if (chord.code ? press.code !== chord.code : press.key.toLowerCase() !== chord.key?.toLowerCase())
    return false;
  const both = press.metaKey && press.ctrlKey;
  const mod = (press.metaKey || press.ctrlKey) && !both;
  if (chord.ctrl ? !both : mod !== chord.mod || both) return false;
  if (press.altKey !== chord.alt) return false;
  return anyShift || press.shiftKey === chord.shift;
}

export function pressOf(chord: Chord): Press {
  return {
    key: chord.key ?? "",
    code: chord.code ?? "",
    metaKey: chord.mod,
    ctrlKey: chord.ctrl,
    altKey: chord.alt,
    shiftKey: chord.shift,
  };
}

export function scopeAllows(scope: Scope, situation: Situation, inFullScreen = false): boolean {
  if (scope === "global") return true;
  if (scope === "pointer" || scope === "editor" || situation.overlay) return false;
  if (scope === "typing-ok") return true;
  return !situation.typing && (!situation.fullScreen || inFullScreen);
}
