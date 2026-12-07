import type { Card } from "./types";

const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

export const hasImage = (body: string): boolean => new RegExp(IMAGE.source).test(body);

export const imageMarkdown = (ref: string): string => `![](${ref})`;

export const withoutImages = (body: string): string => body.replace(IMAGE, "").trim();

export function plainLine(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)*/, "")
    .replace(/\[\[([^\]|\n]*)\|([^\]\n]*)\]\]/g, "$2")
    .replace(/\[\[([^\]|\n]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`|\*|(?<!\w)_|_(?!\w))/g, "")
    .trim();
}

const TASK = /^(\s*(?:>\s?)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

export function toggleTask(body: string, line: number): string {
  const lines = body.split("\n");
  const at = line - 1;
  if (lines[at] === undefined) return body;
  lines[at] = lines[at].replace(
    TASK,
    (_, before: string, mark: string, after: string) =>
      `${before}${mark === " " ? "x" : " "}${after}`,
  );
  return lines.join("\n");
}

export const hasMath = (text: string): boolean =>
  /\$\$[\s\S]+?\$\$|(?<![\\$\w])\$(?=\S)[^$\n]*?(?<=\S)\$(?![\d$])/.test(text);

export function cardLabel(card: Card): string {
  const firstLine = plainLine(withoutImages(card.body).split("\n")[0] ?? "");
  return (
    card.title.trim() ||
    firstLine ||
    (card.kind === "image" || hasImage(card.body) ? "Image" : "Untitled")
  );
}

export function matches(card: Card, query: string): boolean {
  return (
    !query ||
    `${card.title} ${card.body} ${card.source} ${card.tags.join(" ")}`.toLowerCase().includes(query)
  );
}
