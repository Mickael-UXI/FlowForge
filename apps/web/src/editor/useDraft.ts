'use client';

import type { FlowDetail, FlowDocument } from '@flowforge/engine';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api, currentWorkspace } from '@/lib/api';
import { commit, createHistory, redo, undo, type History } from './history';

const AUTOSAVE_MS = 1200;

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface Conflict {
  revision: number;
  document: FlowDocument;
}

interface Backup {
  revision: number;
  document: FlowDocument;
}

const backupKey = (id: string) => `flowforge:draft:${id}`;

function readBackup(id: string): Backup | null {
  try {
    const raw = window.localStorage.getItem(backupKey(id));
    return raw ? (JSON.parse(raw) as Backup) : null;
  } catch {
    return null;
  }
}

function writeBackup(id: string, backup: Backup | null) {
  try {
    if (backup) window.localStorage.setItem(backupKey(id), JSON.stringify(backup));
    else window.localStorage.removeItem(backupKey(id));
  } catch {
    // Storage full or disabled: the draft still lives in memory.
  }
}

/**
 * The editable draft: undo history, autosave against a revision number and the
 * conflict raised when another tab saved first. Local work is never discarded
 * without the person choosing to.
 */
export function useDraft(flow: FlowDetail, readOnly: boolean) {
  const id = flow.id;
  const [history, setHistory] = useState<History>(() => createHistory(flow.draft.document));
  const [saved, setSaved] = useState<FlowDocument>(flow.draft.document);
  const [state, setState] = useState<SaveState>('saved');
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [recovered, setRecovered] = useState<Backup | null>(null);

  const revision = useRef(flow.draft.revision);
  const present = useRef(history.present);
  present.current = history.present;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const inFlight = useRef<Promise<boolean> | null>(null);
  // The workspace this flow was opened from; the last save may run after another is selected.
  const workspace = useRef(currentWorkspace());
  const blocked = useRef(false);

  useEffect(() => {
    const backup = readBackup(id);
    if (backup && JSON.stringify(backup.document) !== JSON.stringify(flow.draft.document)) setRecovered(backup);
  }, [id, flow.draft.document]);

  /** Saves until the latest change is stored. Resolves false when it could not. */
  const save = useCallback(async (): Promise<boolean> => {
    // One request at a time, each based on the revision the previous one returned. A loop,
    // because whoever waited alongside may already have started the next request.
    while (inFlight.current) await inFlight.current;
    if (readOnly || blocked.current) return false;
    if (present.current === savedRef.current) return true;
    const document = present.current;
    const attempt = (async () => {
      setState('saving');
      try {
        const result = await api<{ revision: number }>(`/v1/workflows/${id}/draft`, {
          method: 'PUT',
          workspace: workspace.current,
          body: { baseRevision: revision.current, document },
        });
        revision.current = result.revision;
        savedRef.current = document;
        setSaved(document);
        setMessage('');
        setState(present.current === document ? 'saved' : 'dirty');
        writeBackup(id, null);
        return true;
      } catch (error) {
        const failure = error as ApiFailure;
        writeBackup(id, { revision: revision.current, document: present.current });
        if (failure.code === 'revision_conflict') {
          blocked.current = true;
          setConflict(failure.details as Conflict);
          setState('conflict');
        } else {
          setMessage(failure.message);
          setState('error');
        }
        return false;
      }
    })();
    inFlight.current = attempt;
    const ok = await attempt;
    if (inFlight.current === attempt) inFlight.current = null;
    return ok;
  }, [id, readOnly]);

  // Leaving by a link inside the application cancels the timer below and raises no warning.
  const latestSave = useRef(save);
  latestSave.current = save;
  useEffect(() => () => void latestSave.current(), []);

  useEffect(() => {
    if (history.present === saved || conflict) return;
    setState((current) => (current === 'saving' ? current : 'dirty'));
    const timer = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [history.present, saved, conflict, save]);

  useEffect(() => {
    if (state === 'saved') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [state]);

  const change = useCallback(
    (update: (document: FlowDocument) => FlowDocument, key?: string) => {
      if (readOnly) return;
      setHistory((current) => commit(current, update(current.present), key));
    },
    [readOnly],
  );

  /** Takes what the server has and starts over from it. */
  const adopt = useCallback(
    (document: FlowDocument, nextRevision: number) => {
      revision.current = nextRevision;
      blocked.current = false;
      savedRef.current = document;
      setSaved(document);
      setHistory(createHistory(document));
      setConflict(null);
      setState('saved');
      writeBackup(id, null);
    },
    [id],
  );

  /** Keeps the local draft and writes it over the newer revision. */
  const overwrite = useCallback(async () => {
    if (!conflict) return;
    revision.current = conflict.revision;
    savedRef.current = conflict.document;
    blocked.current = false;
    setSaved(conflict.document);
    setConflict(null);
    await save();
  }, [conflict, save]);

  return {
    document: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    state,
    message,
    conflict,
    recovered,
    revision: () => revision.current,
    change,
    undo: useCallback(() => setHistory(undo), []),
    redo: useCallback(() => setHistory(redo), []),
    save,
    adopt,
    overwrite,
    restoreRecovered: () => {
      if (!recovered) return;
      setHistory((current) => commit(current, recovered.document));
      setRecovered(null);
    },
    discardRecovered: () => {
      writeBackup(id, null);
      setRecovered(null);
    },
  };
}

export type Draft = ReturnType<typeof useDraft>;
