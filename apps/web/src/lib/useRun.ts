'use client';

import type { RunDetail, RunEventView } from '@flowforge/engine';
import { useEffect, useRef, useState } from 'react';
import { api, ApiFailure, currentWorkspace } from './api';

export type Connection = 'idle' | 'live' | 'reconnecting' | 'closed';

const TERMINAL = new Set(['succeeded', 'completed_with_handling', 'failed', 'cancelled']);
const REFRESH_DELAY_MS = 150;

/**
 * One run with live updates. The stream is ordered by sequence: after a drop the
 * browser asks only for what is missing and repeated events are ignored.
 */
export function useRun(runId: string | null) {
  const [run, setRun] = useState<RunDetail | undefined>(undefined);
  const [events, setEvents] = useState<RunEventView[]>([]);
  const [error, setError] = useState<ApiFailure | null>(null);
  const [connection, setConnection] = useState<Connection>('idle');
  const [version, setVersion] = useState(0);
  const lastSeq = useRef(0);

  useEffect(() => {
    setRun(undefined);
    setEvents([]);
    setError(null);
    lastSeq.current = 0;
  }, [runId]);

  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const detail = await api<RunDetail>(`/v1/runs/${runId}`, { signal: controller.signal });
        setRun(detail);
        setError(null);
        return detail;
      } catch (failure) {
        if ((failure as Error).name !== 'AbortError') setError(failure as ApiFailure);
        return null;
      }
    };
    const loadSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), REFRESH_DELAY_MS);
    };

    const start = async () => {
      const detail = await load();
      if (!detail || controller.signal.aborted) return;
      // Earlier history comes in pages; the stream continues from there.
      const history = await api<{ items: RunEventView[] }>(`/v1/runs/${runId}/events?after=${lastSeq.current}`, {
        signal: controller.signal,
      }).catch(() => ({ items: [] as RunEventView[] }));
      const append = (items: RunEventView[]) => {
        const fresh = items.filter((item) => item.seq > lastSeq.current);
        if (!fresh.length) return;
        lastSeq.current = fresh.at(-1)!.seq;
        setEvents((list) => [...list, ...fresh]);
      };
      append(history.items);
      if (TERMINAL.has(detail.status)) return setConnection('closed');

      const workspace = encodeURIComponent(currentWorkspace());
      source = new EventSource(`/v1/runs/${runId}/stream?workspace=${workspace}&after=${lastSeq.current}`);
      source.addEventListener('open', () => setConnection('live'));
      source.addEventListener('run', (message) => {
        append([JSON.parse((message as MessageEvent<string>).data) as RunEventView]);
        loadSoon();
      });
      source.addEventListener('end', () => {
        source?.close();
        setConnection('closed');
        loadSoon();
      });
      source.addEventListener('denied', () => {
        source?.close();
        setConnection('closed');
        setRun(undefined);
        setError(new ApiFailure(403, 'forbidden', 'Seu acesso a esta execução foi encerrado.'));
      });
      source.addEventListener('error', () => setConnection('reconnecting'));
    };
    void start();

    return () => {
      controller.abort();
      clearTimeout(timer);
      source?.close();
      setConnection('idle');
    };
  }, [runId, version]);

  return { run: run?.id === runId ? run : undefined, events, error, connection, reload: () => setVersion((value) => value + 1) };
}

/** Plain-language line for what is happening now. */
export function liveMessage(run: RunDetail, events: RunEventView[]): string {
  const step = run.steps.find((item) => ['running', 'waiting', 'uncertain'].includes(item.status));
  switch (run.status) {
    case 'queued':
      return 'Na fila, aguardando um worker.';
    case 'retry_scheduled': {
      const announced = events.findLast((event) => event.type === 'step.retry_scheduled')?.data.message;
      return typeof announced === 'string' ? announced : 'Uma nova tentativa vai acontecer em instantes.';
    }
    case 'waiting':
      return step ? `"${step.label}" está aguardando o horário previsto.` : 'Em espera.';
    case 'awaiting_confirmation':
      return 'Não sabemos se a chamada foi concluída no destino. Confirme antes de reenviar.';
    case 'cancel_requested':
      return 'Cancelamento solicitado. Nenhuma nova chamada será iniciada.';
    case 'running':
      return step ? `Executando "${step.label}".` : 'Executando.';
    default:
      return '';
  }
}
