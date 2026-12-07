export function newId(prefix: string, taken: Record<string, unknown>): string {
  for (;;) {
    const id = prefix + Math.random().toString(36).slice(2, 8).padEnd(6, "0");
    if (!(id in taken)) return id;
  }
}
