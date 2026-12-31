'use client';

import { isTerminal, type FlowDocument, type Page, type RunDetail, type RunEventView, type RunSummary } from '@flowforge/engine';
import { ChevronDown, ChevronUp } from 'lucide-react';
import Link from 'next/link';
import { formatDateTime, formatDuration } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { liveMessage, type Connection } from '@/lib/useRun';
import { RunActions } from '@/ui/RunActions';
import { RetentionNotice, RunSteps } from '@/ui/RunSteps';
import { ModeBadge, RunBadge } from '@/ui/Status';

interface Props {
  document: FlowDocument;
  flowId: string;
  open: boolean;
  onToggle: () => void;
  run: RunDetail | undefined;
  events: RunEventView[];
  connection: Connection;
  follow: boolean;
  onFollow: (follow: boolean) => void;
  onPick: (runId: string) => void;
  onChanged: () => void;
}

const span = (from: string | null, to: string | null) => (from && to ? formatDuration(new Date(to).getTime() - new Date(from).getTime()) : '—');

/** Collapsible history under the canvas: the followed run and the recent ones. */
export function RunPanel({ flowId, open, onToggle, run, events, connection, follow, onFollow, onPick, onChanged }: Props) {
  const recent = useResource<Page<RunSummary>>(open ? `/v1/runs?workflowId=${flowId}&limit=8` : null, {
    everyMs: run && !isTerminal(run.status) ? 3000 : undefined,
  });
  const message = run ? liveMessage(run, events) : '';

  return (
    <section className="run-panel" aria-label="Histórico de execuções">
      <div className="run-bar">
        <button type="button" className="btn btn-quiet" aria-expanded={open} onClick={onToggle}>
          {open ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronUp size={18} aria-hidden="true" />}
          Execuções
        </button>
        {run ? (
          <span className="row">
            <RunBadge status={run.status} />
            <ModeBadge mode={run.mode} />
          </span>
        ) : null}
        <span className="grow small" role="status">
          {connection === 'reconnecting' ? 'Reconectando ao histórico…' : message}
        </span>
        {run ? (
          <label className="check">
            <input type="checkbox" checked={follow} onChange={(event) => onFollow(event.target.checked)} />
            Acompanhar no canvas
          </label>
        ) : null}
      </div>
      {open ? (
        <div className="run-body">
          <div className="run-recent">
            <h3>Recentes</h3>
            {recent.data?.items.length ? (
              <ul>
                {recent.data.items.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="recent-item" aria-current={item.id === run?.id} onClick={() => onPick(item.id)}>
                      <RunBadge status={item.status} />
                      <span className="small">{formatDateTime(item.queuedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">{recent.loading ? 'Carregando…' : 'Nenhuma execução deste fluxo ainda. Use "Testar".'}</p>
            )}
          </div>
          <div className="run-detail stack">
            {run ? (
              <>
                <dl className="facts">
                  <div>
                    <dt>Espera na fila</dt>
                    <dd>{span(run.queuedAt, run.startedAt)}</dd>
                  </div>
                  <div>
                    <dt>Duração</dt>
                    <dd>{span(run.startedAt, run.finishedAt)}</dd>
                  </div>
                  <div>
                    <dt>Evento correlacionado</dt>
                    <dd className="mono">{run.eventId ?? '—'}</dd>
                  </div>
                </dl>
                {run.payloadRemoved ? <RetentionNotice /> : null}
                <RunActions run={run} onChanged={onChanged} onNewRun={onPick} />
                <RunSteps steps={run.steps} />
                <Link href={`/app/runs/${run.id}`}>Abrir a página desta execução</Link>
              </>
            ) : (
              <p className="muted">Teste o fluxo ou escolha uma execução recente.</p>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
