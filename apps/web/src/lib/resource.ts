'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiFailure, currentWorkspace } from './api';

export interface Resource<T> {
  data: T | undefined;
  error: ApiFailure | null;
  loading: boolean;
  reload: () => void;
  setData: (data: T) => void;
}

/**
 * Loads one GET endpoint. Data belongs to the path and workspace that produced it,
 * so nothing from a previous selection stays on screen.
 */
export function useResource<T>(path: string | null, options: { everyMs?: number } = {}): Resource<T> {
  const key = path ? `${currentWorkspace()} ${path}` : '';
  const [state, setState] = useState<{ key: string; data?: T; error: ApiFailure | null }>({ key, error: null });
  const [version, setVersion] = useState(0);
  const keyRef = useRef(key);
  keyRef.current = key;
  const { everyMs } = options;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const data = await api<T>(path, { signal: controller.signal });
        setState({ key, data, error: null });
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
        const failure = error instanceof ApiFailure ? error : new ApiFailure(0, 'unknown', (error as Error).message);
        // A failed refresh keeps what was already loaded for the same key.
        setState((previous) => ({ key, data: previous.key === key && failure.status !== 403 ? previous.data : undefined, error: failure }));
      }
      if (everyMs && !controller.signal.aborted) timer = setTimeout(load, everyMs);
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, key, everyMs, version]);

  const fresh = state.key === key;
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : null,
    loading: Boolean(path) && (!fresh || (state.data === undefined && !state.error)),
    reload: useCallback(() => setVersion((value) => value + 1), []),
    setData: useCallback((data: T) => setState({ key: keyRef.current, data, error: null }), []),
  };
}
