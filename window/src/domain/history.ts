export interface BoardHistory {
  back: string[];
  forward: string[];
}

export const EMPTY_HISTORY: BoardHistory = { back: [], forward: [] };

const LIMIT = 50;

const keep = (list: string[]): string[] => list.slice(-LIMIT);

export function visited(history: BoardHistory, from: string | null, to: string): BoardHistory {
  if (!from || from === to) return history;
  return { back: keep([...history.back.filter((id) => id !== from), from]), forward: [] };
}

export function stepBack(
  history: BoardHistory,
  current: string,
  exists: (id: string) => boolean,
): { to: string; history: BoardHistory } | null {
  const back = [...history.back];
  for (let to = back.pop(); to !== undefined; to = back.pop()) {
    if (to !== current && exists(to))
      return { to, history: { back, forward: keep([...history.forward, current]) } };
  }
  return null;
}

export function stepForward(
  history: BoardHistory,
  current: string,
  exists: (id: string) => boolean,
): { to: string; history: BoardHistory } | null {
  const step = stepBack({ back: history.forward, forward: history.back }, current, exists);
  return (
    step && { to: step.to, history: { back: step.history.forward, forward: step.history.back } }
  );
}

export function forgetBoard(history: BoardHistory, id: string): BoardHistory {
  const gone = (other: string) => other === id || other.startsWith(`${id}/`);
  return {
    back: history.back.filter((other) => !gone(other)),
    forward: history.forward.filter((other) => !gone(other)),
  };
}
