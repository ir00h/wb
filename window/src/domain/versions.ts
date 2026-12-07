import type { NoteContent, NoteHistory, NoteVersion } from "./types";

export function tipsOf(history: NoteHistory): NoteVersion[] {
  const parents = new Set(history.versions.flatMap((version) => version.parents));
  return history.versions.filter((version) => !parents.has(version.v));
}

export function stepVersion(history: NoteHistory, v: string, by: number): string | null {
  const at = history.versions.findIndex((version) => version.v === v);
  return at < 0 ? null : (history.versions[at + by]?.v ?? null);
}

export function authorWords(author: string): string {
  if (author === "app") return "you, in the app";
  if (author === "wb") return "wb";
  if (author === "outside") return "another program";
  return author.startsWith("agent:") ? `agent ${author.slice(6)}` : author;
}

export function versionWhen(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function hasConflicts(text: string): boolean {
  return /^<<<<<<< /m.test(text) && /^>>>>>>> /m.test(text);
}

type Content = Pick<NoteContent, "title" | "body" | "tags" | "source">;

export function contentText(note: Content): string {
  const meta = [
    ...(note.tags.length ? [`tags: [${note.tags.join(", ")}]`] : []),
    ...(note.source ? [`source: ${note.source}`] : []),
  ];
  const parts = [
    ...(meta.length ? [`---\n${meta.join("\n")}\n---`] : []),
    ...(note.title ? [`# ${note.title}`] : []),
    ...(note.body ? [note.body] : []),
  ];
  return parts.length ? `${parts.join("\n\n")}\n` : "";
}

export function parseContentText(text: string): Content {
  let rest = text.replace(/\r\n/g, "\n");
  const meta = /^---\n([\s\S]*?)\n---\n?/.exec(rest);
  let tags: string[] = [];
  let source = "";
  if (meta) {
    rest = rest.slice(meta[0].length);
    for (const line of (meta[1] ?? "").split("\n")) {
      const [key = "", ...value] = line.split(":");
      const said = value.join(":").trim();
      if (key.trim() === "tags")
        tags = said
          .replace(/^\[|\]$/g, "")
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean);
      if (key.trim() === "source") source = said;
    }
  }
  rest = rest.replace(/^\n+/, "");
  const heading = /^# (.*)(?:\n|$)/.exec(rest);
  const title = (heading?.[1] ?? "").trim();
  const body = (heading ? rest.slice(heading[0].length) : rest)
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  return { title, body, tags, source };
}
