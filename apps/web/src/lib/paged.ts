'use client';

import type { Page } from '@flowforge/engine';
import { useState } from 'react';
import type { ApiFailure } from './api';
import { api } from './api';
import { useResource } from './resource';

/** First page plus the following ones loaded on demand. `path` already has a query string. */
export function usePaged<T, Extra extends object = object>(path: string) {
  const first = useResource<Page<T> & Extra>(path);
  const [more, setMore] = useState<{ path: string; items: T[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<ApiFailure | null>(null);
  const extra = more?.path === path ? more : null;
  const cursor = extra ? extra.cursor : (first.data?.nextCursor ?? null);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api<Page<T>>(`${path}&cursor=${encodeURIComponent(cursor)}`);
      setMore({ path, items: [...(extra?.items ?? []), ...page.items], cursor: page.nextCursor });
    } catch (error) {
      setMoreError(error as ApiFailure);
    } finally {
      setLoadingMore(false);
    }
  };

  return {
    data: first.data,
    error: first.error ?? moreError,
    loading: first.loading,
    items: [...(first.data?.items ?? []), ...(extra?.items ?? [])],
    hasMore: Boolean(cursor),
    loadingMore,
    loadMore,
    reload: () => {
      setMore(null);
      first.reload();
    },
  };
}

export const query = (path: string, values: Record<string, string | number | undefined>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') params.set(key, String(value));
  return `${path}?${params.toString()}`;
};
