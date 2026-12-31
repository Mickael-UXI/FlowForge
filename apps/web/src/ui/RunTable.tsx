import { TRIGGER_LABELS, type RunSummary } from '@flowforge/engine';
import Link from 'next/link';
import { formatDuration, formatShort } from '@/lib/format';
import { ModeBadge, RunBadge } from './Status';

export function RunTable({ runs, showFlow = true, suffix = '' }: { runs: RunSummary[]; showFlow?: boolean; suffix?: string }) {
  return (
    <div className="table-wrap">
      <table className="responsive">
        <thead>
          <tr>
            <th scope="col">Execução</th>
            <th scope="col">Estado</th>
            <th scope="col">Ambiente</th>
            <th scope="col">Gatilho</th>
            <th scope="col">Duração</th>
            <th scope="col">Parou em</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.id}>
              <td data-label="Execução">
                <span>
                  <Link href={`/app/runs/${run.id}${suffix}`}>{showFlow ? run.workflowName : formatShort(run.queuedAt)}</Link>
                  <br />
                  <span className="small muted">
                    {showFlow ? formatShort(run.queuedAt) : ''}
                    {run.versionNumber ? ` v${run.versionNumber}` : ' rascunho'}
                  </span>
                </span>
              </td>
              <td data-label="Estado">
                <RunBadge status={run.status} />
              </td>
              <td data-label="Ambiente">
                <ModeBadge mode={run.mode} />
              </td>
              <td data-label="Gatilho">{TRIGGER_LABELS[run.triggerKind]}</td>
              <td data-label="Duração">
                <span>
                  {formatDuration(run.durationMs)}
                  <span className="small muted"> fila {formatDuration(run.queueMs)}</span>
                </span>
              </td>
              <td data-label="Parou em">
                <span className="small">
                  {run.stoppedAt ?? '—'}
                  {run.errorMessage ? <span className="muted"> {run.errorMessage}</span> : null}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
