'use client';

import { RUN_STATUS_LABELS, STEP_STATUS_LABELS, type CompareResponse, type FlowSummary, type Page, type RunSummary, type StepStatus } from '@flowforge/engine';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { formatDuration, formatShort } from '@/lib/format';
import { query } from '@/lib/paged';
import { useResource } from '@/lib/resource';
import { JsonView } from '@/ui/JsonView';
import { ErrorState, Loading } from '@/ui/States';
import { ModeBadge, RunBadge } from '@/ui/Status';

const CHANGES = { same: 'Igual', changed: 'Mudou', added: 'Só na segunda', removed: 'Só na primeira', unpaired: 'Sem par' } as const;
const PORTS: Record<string, string> = { out: 'Seguir', true: 'Sim', false: 'Não', error: 'Erro', default: 'Outra opção' };
const OPERATORS: Record<string, string> = { eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', contains: 'contém', exists: 'existe' };
const REASONS = { decision: 'a decisão foi diferente', status: 'o resultado do bloco foi diferente', path: 'os caminhos se separaram' };

type Side = NonNullable<CompareResponse['comparison']['divergence']>['left'];

/** What one execution did with a block, in words. */
function outcome(result: CompareResponse['comparison']['blocks'][number]['left']): string {
  if (!result) return 'Não executado';
  const status = STEP_STATUS_LABELS[result.status as StepStatus] ?? result.status;
  return result.port && result.port !== 'out' ? `${status}, saiu por ${PORTS[result.port] ?? result.port}` : status;
}

/** Route taken and, for a condition, the value evaluated against that version's limit. */
function describe(side: Side): string {
  if (!side) return 'não passou por este bloco';
  const route = side.port ? `saiu por ${PORTS[side.port] ?? side.port}` : (STEP_STATUS_LABELS[side.status as StepStatus] ?? side.status);
  const config = side.config ?? {};
  if (!('path' in config) || !('value' in config)) return route;
  const detail = (side.detail ?? {}) as { actual?: unknown };
  const actual = detail.actual === undefined ? 'ausente' : JSON.stringify(detail.actual);
  return `${route} (valor ${actual}, regra ${String(config.path)} ${OPERATORS[String(config.op)] ?? config.op} ${JSON.stringify(config.value)})`;
}

function Compare() {
  const router = useRouter();
  const params = useSearchParams();
  const flow = params.get('flow') ?? '';
  const left = params.get('left') ?? '';
  const right = params.get('right') ?? '';
  const flows = useResource<Page<FlowSummary>>('/v1/workflows?limit=100');
  const runs = useResource<Page<RunSummary>>(flow ? query('/v1/runs', { workflowId: flow, limit: 100 }) : null);
  const result = useResource<CompareResponse>(left && right ? query('/v1/compare', { left, right }) : null);

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    router.replace(`/app/compare?${next.toString()}`, { scroll: false });
  };
  const pick = (name: 'left' | 'right', label: string) => (
    <label className="field grow">
      <span>{label}</span>
      <select className="input" value={params.get(name) ?? ''} onChange={(event) => set({ [name]: event.target.value })} disabled={!flow}>
        <option value="">Escolha uma execução</option>
        {(runs.data?.items ?? []).map((run) => (
          <option key={run.id} value={run.id}>
            {formatShort(run.queuedAt)}, {run.versionNumber ? `v${run.versionNumber}` : 'rascunho'}, {RUN_STATUS_LABELS[run.status]}
          </option>
        ))}
      </select>
    </label>
  );
  const data = result.data;

  return (
    <div className="page">
      <h1>Comparar execuções</h1>
      <div className="row">
        <label className="field grow">
          <span>Fluxo</span>
          <select className="input" value={flow} onChange={(event) => set({ flow: event.target.value, left: '', right: '' })}>
            <option value="">Escolha um fluxo</option>
            {(flows.data?.items ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {pick('left', 'Primeira')}
        {pick('right', 'Segunda')}
      </div>
      {result.error ? <ErrorState error={result.error} onRetry={result.reload} /> : null}
      {result.loading ? <Loading /> : null}
      {!left || !right ? <p className="muted">Escolha duas execuções do mesmo fluxo.</p> : null}
      {data ? (
        <>
          <div className="io">
            {([data.left, data.right] as const).map((run, index) => (
              <div key={run.id} className="card stack">
                <h2>{index === 0 ? 'Primeira' : 'Segunda'}</h2>
                <div className="row">
                  <ModeBadge mode={run.mode} />
                  <RunBadge status={run.status} />
                </div>
                <p>
                  {run.versionNumber ? `Versão ${run.versionNumber}` : 'Rascunho'}, duração {formatDuration(run.durationMs)}
                </p>
                <Link href={`/app/runs/${run.id}`}>Abrir execução</Link>
                <JsonView value={index === 0 ? data.inputs.left : data.inputs.right} label="Entrada" />
              </div>
            ))}
          </div>
          {data.comparison.divergence ? (
            <div className="notice tone-warning" role="status">
              <div>
                <strong>
                  Primeira diferença: {data.comparison.divergence.label}
                  {/[.?!]$/.test(data.comparison.divergence.label) ? '' : '.'}
                </strong>{' '}
                Aqui {REASONS[data.comparison.divergence.reason]}.
                Primeira: {describe(data.comparison.divergence.left)}. Segunda: {describe(data.comparison.divergence.right)}.
              </div>
            </div>
          ) : (
            <p className="notice tone-success">
              <span>As duas execuções seguiram o mesmo caminho com os mesmos resultados.</span>
            </p>
          )}
          <div className="table-wrap">
            <table className="responsive">
              <thead>
                <tr>
                  <th scope="col">Bloco</th>
                  <th scope="col">Na primeira</th>
                  <th scope="col">Na segunda</th>
                  <th scope="col">Desenho do bloco</th>
                </tr>
              </thead>
              <tbody>
                {data.comparison.blocks.map((block) => (
                  <tr key={block.nodeId}>
                    <td data-label="Bloco">{block.label}</td>
                    <td data-label="Na primeira">{outcome(block.left)}</td>
                    <td data-label="Na segunda">{outcome(block.right)}</td>
                    <td data-label="Desenho do bloco">{CHANGES[block.change]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">Valores mascarados não entram na comparação como se estivessem disponíveis.</p>
        </>
      ) : null}
    </div>
  );
}

export default function ComparePage() {
  return (
    <Suspense>
      <Compare />
    </Suspense>
  );
}
