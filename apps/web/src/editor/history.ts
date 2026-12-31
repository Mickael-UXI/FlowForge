import type { FlowDocument } from '@flowforge/engine';

export const HISTORY_LIMIT = 100;

export interface History {
  past: FlowDocument[];
  present: FlowDocument;
  future: FlowDocument[];
  /** Field being edited; further edits with the same key join the last step. */
  key?: string;
}

export const createHistory = (present: FlowDocument): History => ({ past: [], present, future: [] });

export function commit(history: History, next: FlowDocument, key?: string): History {
  if (next === history.present) return history;
  if (key && key === history.key) return { ...history, present: next, future: [] };
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [], key };
}

export function undo(history: History): History {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future };
}
