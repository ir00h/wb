export type NoteVersion = { id: string, v: string, parents: Array<string>, hash: string, at: number, author: string, sealed: boolean, copiedFrom?: string, };
