export interface StarterRules {
  title: string;
  body: string;
}

export interface Backlink {
  board: string;
  id: string;
  title: string;
  section: string | null;
  label: string | null;
}

export interface WorkspaceHit {
  board: string;
  boardName: string;
  id: string;
  title: string;
  section: string | null;
  tags: string[];
  excerpt: string;
}

export type FileOpening = "opened" | "revealed" | "unavailable";
