'use client';

import { MODE_LABELS, RUN_STATUS_LABELS, TRIGGER_LABELS, type FlowSummary, type Page, type RunSummary } from '@flowforge/engine';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { query, usePaged } from '@/lib/paged';
import { useResource } from '@/lib/resource';
import { RunTable } from '@/ui/RunTable';
import { Empty, ErrorState, Loading } from '@/ui/States';

const FILTERS = ['workflowId', 'status', 'mode', 'trigger', 'version', 'from', 'to'] as const;

function Runs() {
  const router = useRouter();
  const params = useSearchParams();
  const values = Object.fromEntries(FILTERS.map((name) => [name, params.get(name) ?? ''])) as Record<(typeof FILTERS)[number], string>;
  const flows = useResource<Page<FlowSummary>>('/v1/workflows?limit=100');
  // Dates are local days; the API receives exact instants.
  const day = (value: string, end: boolean) => (value ? new Date(`${value}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString() : '');
  const list = usePaged<RunSummary>(query('/v1/runs', { ...values, from: day(values.from, false), to: day(values.to, true) }));

  // Filters live in the address, so going back keeps them.
  const set = (name: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(name, value);
    else next.delete(name);
    router.replace(`/app/runs?${next.toString()}`, { scroll: false });
  };

  const select = (name: (typeof FILTERS)[number], label: string, options: [string, string][]) => (
    <label className="field">
      <span className="small">{label}</span>
      <select className="input" value={values[name]} onChange={(event) => set(name, event.target.value)}>
        <option value="">Todos</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="page">
      <h1>Execuções</h1>
      <div className="row" role="search">
        {select('workflowId', 'Fluxo', (flows.data?.items ?? []).map((flow) => [flow.id, flow.name]))}
        {select('status', 'Estado', Object.entries(RUN_STATUS_LABELS))}
        {select('mode', 'Ambiente', Object.entries(MODE_LABELS))}
        {select('trigger', 'Gatilho', Object.entries(TRIGGER_LABELS))}
        <label className="field">
          <span className="small">Versão</span>
          <input className="input" type="number" min={1} value={values.version} onChange={(event) => set('version', event.target.value)} />
        </label>
        <label className="field">
          <span className="small">De</span>
          <input className="input" type="date" value={values.from} onChange={(event) => set('from', event.target.value)} />
        </label>
        <label className="field">
          <span className="small">Até</span>
          <input className="input" type="date" value={values.to} onChange={(event) => set('to', event.target.value)} />
        </label>
      </div>
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.loading ? <Loading /> : null}
      {list.data && !list.items.length ? (
        <Empty title="Nenhuma execução encontrada">
          <p>Teste um fluxo no editor ou ajuste os filtros.</p>
        </Empty>
      ) : null}
      {list.items.length ? <RunTable runs={list.items} suffix={params.size ? `?volta=${encodeURIComponent(params.toString())}` : ''} /> : null}
      <div className="row">
        <button type="button" className="btn" onClick={list.reload}>
          Atualizar
        </button>
        {list.hasMore ? (
          <button type="button" className="btn" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
            Carregar mais
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function RunsPage() {
  return (
    <Suspense>
      <Runs />
    </Suspense>
  );
}
