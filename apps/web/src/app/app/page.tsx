'use client';

import type { Dashboard, ModeMetrics } from '@flowforge/engine';
import { CalendarClock, Library, Play, Plus } from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useCreateFlow } from '@/lib/flows';
import { formatDateInZone, formatDuration } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { useSession } from '@/lib/session';
import { RunTable } from '@/ui/RunTable';
import { ErrorState, Loading } from '@/ui/States';
import { FlowBadge } from '@/ui/Status';

const REFRESH_MS = 5000;

function Metrics({ title, data }: { title: string; data: ModeMetrics }) {
  const rows: [string, string | number][] = [
    ['Execuções', data.runs],
    ['Falhas definitivas', data.failed],
    ['Concluídas com tratamento', data.handled],
    ['Recuperadas por nova tentativa', data.recoveredByRetry],
    ['Duração mediana', formatDuration(data.medianDurationMs)],
    ['Espera mediana na fila', formatDuration(data.medianQueueMs)],
  ];
  return (
    <div className="card stack">
      <h3>{title}</h3>
      {data.runs === 0 ? (
        <p className="muted">Sem execuções no período, então não há o que medir.</p>
      ) : (
        <>
          <dl className="metrics">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt className="muted small">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {data.attemptsByConnection.length ? (
            <p className="small">
              {data.attemptsByConnection.map((item) => (
                <span key={item.connection}>
                  Conexão <code>{item.connection}</code>: {item.attempts} tentativas, {item.failures} sem sucesso.{' '}
                </span>
              ))}
            </p>
          ) : (
            <p className="small muted">Nenhuma chamada de API no período.</p>
          )}
        </>
      )}
    </div>
  );
}

export default function DashboardPage() {
  const { workspace, me, can, refresh } = useSession();
  const { data, error, reload } = useResource<Dashboard>('/v1/dashboard', { everyMs: REFRESH_MS });
  const { create, creating } = useCreateFlow();

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const dismiss = async () => {
    await api('/v1/workspace', { method: 'PATCH', body: { demoDismissed: true } });
    await refresh();
  };
  const showGuide = me.demo && !workspace.demoDismissed && data.recentRuns.length === 0;

  return (
    <div className="page">
      <div className="row between">
        <h1>Painel</h1>
        {can('edit') ? (
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={creating} onClick={() => void create({ name: 'Novo fluxo' })}>
              <Plus size={18} aria-hidden="true" />
              Novo fluxo
            </button>
            <Link className="btn" href="/app/library">
              <Library size={18} aria-hidden="true" />
              Usar modelo
            </Link>
          </div>
        ) : null}
      </div>

      {showGuide ? (
        <section className="card stack" aria-labelledby="guia">
          <h2 id="guia">Demonstração guiada</h2>
          <p className="muted">Tudo roda nesta máquina, com dados sintéticos e uma API local de demonstração.</p>
          <ol className="steps">
            <li>Copie o modelo Triagem de pedidos.</li>
            <li>Teste com o pedido P-1042: a API falha uma vez com 503 e responde na segunda tentativa.</li>
            <li>Publique e envie um evento assinado.</li>
            <li>Veja o histórico e compare duas execuções.</li>
          </ol>
          <div className="row">
            {can('edit') ? (
              <button type="button" className="btn btn-primary" disabled={creating} onClick={() => void create({ templateSlug: 'triagem-pedidos' })}>
                <Play size={18} aria-hidden="true" />
                Começar pela triagem
              </button>
            ) : null}
            <button type="button" className="btn btn-quiet" onClick={() => void dismiss()}>
              Dispensar
            </button>
          </div>
        </section>
      ) : null}

      {data.attention.length ? (
        <section className="stack" aria-labelledby="atencao">
          <h2 id="atencao">Precisam de atenção</h2>
          <RunTable runs={data.attention} />
        </section>
      ) : null}

      <div className="cards">
        <section className="card stack" aria-labelledby="continuar">
          <h2 id="continuar">Continuar editando</h2>
          {data.continueEditing.length ? (
            <ul className="stack">
              {data.continueEditing.map((flow) => (
                <li key={flow.id} className="row between">
                  <Link href={`/app/flows/${flow.id}`}>{flow.name}</Link>
                  <FlowBadge status={flow.status} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nenhum fluxo ainda. Comece em branco ou por um modelo.</p>
          )}
          <p className="small muted">
            {data.activeFlows} de {data.flows} fluxos ativos.
          </p>
        </section>
        <section className="card stack" aria-labelledby="proximo">
          <h2 id="proximo">Próximo agendamento</h2>
          {data.nextSchedule ? (
            <>
              <p className="row">
                <CalendarClock size={18} aria-hidden="true" />
                <strong>{formatDateInZone(data.nextSchedule.nextRunAt, workspace.timezone)}</strong>
              </p>
              <Link href={`/app/flows/${data.nextSchedule.workflowId}`}>{data.nextSchedule.name}</Link>
              <p className="small muted">
                {data.nextSchedule.description}. Horário mostrado em {workspace.timezone}.
              </p>
            </>
          ) : (
            <p className="muted">Nenhum agendamento ativo.</p>
          )}
        </section>
      </div>

      <section className="stack" aria-labelledby="recentes">
        <div className="row between">
          <h2 id="recentes">Execuções recentes</h2>
          {data.recentRuns.length ? <Link href="/app/runs">Ver todas</Link> : null}
        </div>
        {data.recentRuns.length ? <RunTable runs={data.recentRuns} /> : <p className="muted">Nada foi executado neste workspace.</p>}
      </section>

      <section className="stack" aria-labelledby="numeros">
        <h2 id="numeros">Últimos {data.metrics.days} dias</h2>
        <div className="cards">
          <Metrics title="Testes" data={data.metrics.test} />
          <Metrics title="Publicadas" data={data.metrics.live} />
        </div>
      </section>
    </div>
  );
}
