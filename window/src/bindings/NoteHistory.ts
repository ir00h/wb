import type { NoteVersion } from "./NoteVersion";

export type NoteHistory = { head: string | null, created: number | null, versions: Array<NoteVersion>, };
