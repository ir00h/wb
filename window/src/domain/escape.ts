const PUNCTUATION = /[!-/:-@[-`{-~]/;
const SPACE = /\s/;
const WORD = /[\p{L}\p{N}]/u;

export interface Where {
  before: string;
  after: string;
  cell: boolean;
  label: boolean;
}

function startsBlock(rest: string): boolean {
  return (
    /^#{1,6}(?:[ \t]|$)/.test(rest) ||
    /^>/.test(rest) ||
    /^[-+*](?:[ \t]|$)/.test(rest) ||
    /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(rest) ||
    /^(?:=+|-+)[ \t]*$/.test(rest) ||
    /^(?:`{3,}|~{3,})/.test(rest) ||
    /^\[[ xX]\](?:[ \t]|$)/.test(rest)
  );
}

export function escapeText(value: string, where: Where): string {
  const characters = [...value];
  const at = (index: number): string =>
    index < 0
      ? where.before.slice(-1)
      : index >= characters.length
        ? where.after.slice(0, 1)
        : (characters[index] ?? "");
  const lineStarts = (index: number): boolean =>
    index === 0
      ? where.before === "" || where.before.endsWith("\n")
      : characters[index - 1] === "\n";
  const spaceAt = (index: number) => at(index) === "" || SPACE.test(at(index));
  let out = "";
  for (let index = 0; index < characters.length; index++) {
    const character = characters[index] ?? "";
    const rest = characters.slice(index).join("").split("\n")[0] ?? "";
    const digits = lineStarts(index) ? /^(\d{1,9})[.)](?:[ \t]|$)/.exec(rest)?.[1] : undefined;
    let needsEscape = false;
    if (lineStarts(index) && startsBlock(rest)) needsEscape = true;
    else if (digits) {
      out += `${digits}\\`;
      index += digits.length - 1;
      continue;
    }
    switch (character) {
      case "\\":
        needsEscape ||=
          PUNCTUATION.test(at(index + 1)) || at(index + 1) === "" || at(index + 1) === "\n";
        break;
      case "*":
        needsEscape ||= !(spaceAt(index - 1) && spaceAt(index + 1));
        break;
      case "_":
        needsEscape ||= !(
          (WORD.test(at(index - 1)) && WORD.test(at(index + 1))) ||
          (spaceAt(index - 1) && spaceAt(index + 1))
        );
        break;
      case "~":
        needsEscape ||=
          value.indexOf("~") !== index ||
          value.lastIndexOf("~") !== index ||
          where.before.endsWith("~") ||
          where.after.startsWith("~");
        break;
      case "`":
        needsEscape = true;
        break;
      case "[": {
        const ahead = rest + (rest.length === characters.length - index ? where.after : "");
        needsEscape ||=
          where.label ||
          /^\[[^\]]*\][([]/.test(ahead) ||
          (lineStarts(index) && /^\[[^\]]+\]:/.test(ahead));
        break;
      }
      case "]":
        needsEscape ||= where.label;
        break;
      case "<":
        needsEscape ||= /[A-Za-z/!?]/.test(at(index + 1));
        break;
      case "&":
        needsEscape ||= /^&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(rest);
        break;
      case "|":
        needsEscape ||= where.cell;
        break;
    }
    out += needsEscape ? `\\${character}` : character;
  }
  return out;
}
