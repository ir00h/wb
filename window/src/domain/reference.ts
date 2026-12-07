export interface NoteReference {
  board: string;
  boardName: string;
  id: string;
  title: string;
  section: string;
  tags: readonly string[];
  file?: string | null;
  workspace?: string | null;
}

const isControl = (char: string): boolean => {
  const code = char.charCodeAt(0);
  return code <= 0x1f || code === 0x7f || code === 0x2028 || code === 0x2029;
};
const hasControl = (text: string): boolean => [...text].some(isControl);

function oneLine(text: string): string {
  let out = "";
  let afterControl = false;
  for (const char of text) {
    const control = isControl(char);
    if (!control) out += char;
    else if (!afterControl) out += " ";
    afterControl = control;
  }
  return out.trim();
}

export function shellQuote(text: string): string {
  if (!hasControl(text)) return `'${text.replace(/'/g, `'\\''`)}'`;
  const escaped = [...text]
    .map((char) => {
      if (char === "\\" || char === "'") return `\\${char}`;
      if (char === "\n") return "\\n";
      if (char === "\t") return "\\t";
      if (char === "\r") return "\\r";
      if (isControl(char)) return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
      return char;
    })
    .join("");
  return `$'${escaped}'`;
}

export function referenceText(note: NoteReference): string {
  const id = `${note.board}#${note.id}`;
  const workspace = note.workspace ? `--workspace ${shellQuote(note.workspace)} ` : "";
  const lines = [
    `Whiteboard note: ${oneLine(note.title) || "(untitled)"}`,
    `- id: ${oneLine(id)}`,
    `- board: ${oneLine(note.boardName) || oneLine(note.board)}`,
  ];
  const section = oneLine(note.section);
  if (section) lines.push(`- section: ${section}`);
  const tags = note.tags.map(oneLine).filter(Boolean);
  if (tags.length) lines.push(`- tags: ${tags.join(", ")}`);
  if (note.file && !hasControl(note.file)) lines.push(`- file: ${note.file}`);
  lines.push(`- read it with: wb ${workspace}note show ${shellQuote(id)}`);
  return lines.join("\n");
}

export function referencesText(notes: readonly NoteReference[]): string {
  return notes.map(referenceText).join("\n\n");
}
