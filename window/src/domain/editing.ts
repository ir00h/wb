export interface Edit {
  from: number;
  to: number;
  insert: string;
  select: [number, number];
}

const INDENT = "    ";

const ITEM = /^(\s*(?:>\s?)*)((?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?(.*)$/;

const lineStart = (text: string, at: number): number => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number): number =>
  (text.indexOf("\n", at) + 1 || text.length + 1) - 1;

function nextMarker(marker: string): string {
  return marker.replace(/^\d+/, (number) => String(Number(number) + 1)).replace(/\[[xX]\]/, "[ ]");
}

export function onEnter(text: string, start: number, end: number): Edit | null {
  if (start !== end) return null;
  const from = lineStart(text, start);
  const item = ITEM.exec(text.slice(from, start));
  if (!item) return null;
  const [, lead = "", marker = "", words = ""] = item;
  const quoted = lead.includes(">");
  if (!marker && !quoted) return null;
  if (!words.trim() && start === lineEnd(text, start))
    return { from, to: start, insert: "", select: [from, from] };
  const insert = `\n${lead}${nextMarker(marker)}`;
  return { from: start, to: end, insert, select: [start + insert.length, start + insert.length] };
}

export function onTab(text: string, start: number, end: number, outwards: boolean): Edit | null {
  const from = lineStart(text, start);
  const to = lineEnd(text, end);
  const lines = text.slice(from, to).split("\n");
  if (!lines.some((line) => ITEM.exec(line)?.[2])) return null;
  let first = 0;
  let total = 0;
  const moved = lines.map((line, index) => {
    const before = line.length;
    const after = outwards ? line.replace(/^( {1,4}|\t)/, "") : line.trim() ? INDENT + line : line;
    if (index === 0) first = after.length - before;
    total += after.length - before;
    return after;
  });
  const insert = moved.join("\n");
  const newStart = Math.max(from, start + first);
  return {
    from,
    to,
    insert,
    select: start === end ? [newStart, newStart] : [newStart, Math.max(newStart, end + total)],
  };
}

export function wrap(text: string, start: number, end: number, mark: string): Edit {
  const size = mark.length;
  const inside = text.slice(start, end);
  if (inside.length >= 2 * size && inside.startsWith(mark) && inside.endsWith(mark)) {
    const bare = inside.slice(size, -size);
    return { from: start, to: end, insert: bare, select: [start, start + bare.length] };
  }
  if (text.slice(start - size, start) === mark && text.slice(end, end + size) === mark) {
    return {
      from: start - size,
      to: end + size,
      insert: inside,
      select: [start - size, end - size],
    };
  }
  return {
    from: start,
    to: end,
    insert: `${mark}${inside}${mark}`,
    select: [start + size, end + size],
  };
}

export interface TypedLink {
  start: number;
  query: string;
}

export function linkBeingTyped(text: string, cursor: number): TypedLink | null {
  const line = text.slice(lineStart(text, cursor), cursor);
  const open = line.lastIndexOf("[[");
  if (open < 0) return null;
  const query = line.slice(open + 2);
  const inCode = (line.slice(0, open).match(/`/g)?.length ?? 0) % 2 === 1;
  if (inCode || /[\]|#[]/.test(query) || query.length > 60) return null;
  return { start: cursor - line.length + open, query };
}

export function completeLink(text: string, typed: TypedLink, cursor: number, id: string): Edit {
  const to = text.startsWith("]]", cursor) ? cursor + 2 : cursor;
  const insert = `[[${id}]]`;
  return {
    from: typed.start,
    to,
    insert,
    select: [typed.start + insert.length, typed.start + insert.length],
  };
}

export function pasteLink(text: string, start: number, end: number, pasted: string): Edit | null {
  const address = pasted.trim();
  if (start === end || !/^https?:\/\/\S+$/i.test(address) || text.slice(start, end).includes("\n"))
    return null;
  const insert = `[${text.slice(start, end)}](${address})`;
  return { from: start, to: end, insert, select: [start + insert.length, start + insert.length] };
}
