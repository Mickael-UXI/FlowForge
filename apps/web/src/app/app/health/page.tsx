'use client';

import type { SystemStatus } from '@flowforge/engine';
import { formatDateTime } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { ErrorState, Loading } from '@/ui/States';
import { Tag } from '@/ui/Status';

const REFRESH_MS = 5000;
const NAMES: Record<string, string> = { worker: 'Worker (executa os blocos)', scheduler: 'Agendador' };

export default function HealthPage() {
  const { data, error, reload } = useResource<SystemStatus>('/v1/system', { everyMs: REFRESH_MS });
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const rows: [string, boolean, string][] = [
    ['API', !error, error ? error.message : 'Respondendo.'],
    ['Banco de dados', data.database, data.database ? 'Respondendo.' : 'Sem resposta.'],
    [
      'Fila (Redis)',
      data.queue !== null,
      data.queue ? `${data.queue.waiting} aguardando, ${data.queue.active} em execução, ${data.queue.failed} com falha.` : 'Sem resposta.',
    ],
    ...data.components.map(
      (component): [string, boolean, string] => [
        NAMES[component.name] ?? component.name,
        component.healthy,
        component.seenAt ? `Último sinal em ${formatDateTime(component.seenAt)}.` : 'Nunca respondeu. Verifique se o worker está rodando.',
      ],
    ),
  ];
  return (
    <div className="page">
      <h1>Saúde do sistema</h1>
      <ul className="cards">
        {rows.map(([name, healthy, detail]) => (
          <li key={name} className="card stack">
            <div className="row between">
              <h2>{name}</h2>
              <Tag tone={healthy ? 'success' : 'error'} label={healthy ? 'Funcionando' : 'Indisponível'} />
            </div>
            <p className="small muted">{detail}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
