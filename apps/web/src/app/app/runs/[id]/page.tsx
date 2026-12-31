'use client';

import { TRIGGER_LABELS } from '@flowforge/engine';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { formatDateTime, formatDuration } from '@/lib/format';
import { liveMessage, useRun } from '@/lib/useRun';
import { FlowPreview } from '@/ui/FlowPreview';
import { JsonView } from '@/ui/JsonView';
import { RunActions } from '@/ui/RunActions';
import { RunSteps } from '@/ui/RunSteps';
import { ErrorState, Loading } from '@/ui/States';
import { ModeBadge, RunBadge } from '@/ui/Status';

function Detail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const back = useSearchParams().get('volta');
  const { run, events, error, connection, reload } = useRun(id);

  if (error && !run) return <ErrorState error={error} onRetry={reload} />;
  if (!run) return <Loading />;
  const facts: [string, string][] = [
    ['Gatilho', TRIGGER_LABELS[run.triggerKind]],
    ['Versão', run.versionNumber ? `v${run.versionNumber}` : 'rascunho (teste)'],
    ['Entrou na fila', formatDateTime(run.queuedAt)],
    ['Espera na fila', formatDuration(run.queueMs)],
    ['Duração', formatDuration(run.durationMs)],
    ['Espera intencional', formatDuration(run.waitTotalMs)],
    ...(run.eventId ? ([['Evento correlacionado', run.eventId]] as [string, string][]) : []),
  ];
  const message = liveMessage(run, events);

  return (
    <div className="page">
      <p className="small">
        <Link href={back ? `/app/runs?${back}` : '/app/runs'}>Voltar para a lista</Link>
      </p>
      <div className="row between">
        <h1>{run.workflowName}</h1>
        <div className="row">
          <ModeBadge mode={run.mode} />
          <RunBadge status={run.status} />
        </div>
      </div>
      <p className="small muted mono">{run.id}</p>
      {run.originRunId ? (
        <p className="small">
          {run.retryMode === 'resume' ? 'Retomada de' : 'Nova execução de'} <Link href={`/app/runs/${run.originRunId}`}>{run.originRunId}</Link>
        </p>
      ) : null}

      <p role="status" aria-live="polite">
        {message}
        {connection === 'reconnecting' ? ' Reconectando ao histórico…' : ''}
      </p>
      {run.error ? (
        <div className="notice tone-error">
          <div>
            <strong>Onde parou: {run.stoppedAt ?? 'sem bloco'}.</strong> {run.error.message}
          </div>
        </div>
      ) : null}
      {run.payloadRemoved ? (
        <p className="notice tone-warning">
          <span>Os dados desta execução foram removidos pela política de retenção. Estados e tempos continuam disponíveis.</span>
        </p>
      ) : null}

      <RunActions run={run} onChanged={reload} onNewRun={(next) => router.push(`/app/runs/${next}`)} />

      <dl className="card facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <section className="stack" aria-labelledby="desenho">
        <div className="row between">
          <h2 id="desenho">Desenho usado nesta execução</h2>
          <Link href={`/app/compare?flow=${run.workflowId}&left=${run.id}`}>Comparar com outra execução</Link>
        </div>
        <FlowPreview document={run.document} states={new Map(run.steps.map((step) => [step.nodeId, step.status]))} />
      </section>

      <section className="stack" aria-labelledby="passos">
        <h2 id="passos">Passo a passo</h2>
        <RunSteps steps={run.steps} />
      </section>

      <div className="io">
        <section className="stack">
          <h2>Entrada da execução</h2>
          <JsonView value={run.input} />
        </section>
        <section className="stack">
          <h2>Registros criados</h2>
          {run.records.length ? (
            run.records.map((record) => (
              <div key={record.id}>
                <p>
                  Lista <code>{record.list}</code>
                </p>
                <JsonView value={record.value} />
              </div>
            ))
          ) : (
            <p className="muted">Nenhum registro.</p>
          )}
        </section>
      </div>
    </div>
  );
}

export default function RunPage() {
  return (
    <Suspense>
      <Detail />
    </Suspense>
  );
}
