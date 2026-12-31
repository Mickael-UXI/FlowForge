import { type StepView } from '@flowforge/engine';
import { formatDateTime, formatDuration } from '@/lib/format';
import { JsonView } from './JsonView';
import { StepBadge } from './Status';

const OUTCOMES = {
  running: 'em andamento',
  success: 'sucesso',
  retryable: 'falha temporária',
  permanent: 'falha definitiva',
  uncertain: 'resultado incerto',
  cancelled: 'cancelada',
} as const;

const ERROR_CLASSES: Record<string, string> = {
  configuration: 'Configuração',
  invalid_input: 'Dados de entrada',
  temporary: 'Falha temporária',
  rate_limited: 'Limite de requisições',
  permanent: 'Recusa definitiva',
  cancelled: 'Cancelamento',
  uncertain_effect: 'Efeito não confirmado',
};

const PORTS: Record<string, string> = { out: 'Seguir', true: 'Sim', false: 'Não', error: 'Erro', default: 'Outra opção' };

/** The value a condition looked at, with its type, so 0, false, null and absent differ. */
function Evaluated({ detail }: { detail: Record<string, unknown> }) {
  if (!('actualType' in detail)) return null;
  const actual = detail.actualType === 'absent' || detail.actual === undefined ? 'ausente' : JSON.stringify(detail.actual);
  return (
    <p className="small">
      Valor avaliado em <code>{String(detail.path)}</code>: <code>{actual}</code> ({String(detail.actualType)})
    </p>
  );
}

export function RetentionNotice() {
  return (
    <p className="notice tone-warning">
      <span>Os dados desta execução foram removidos pela política de retenção. Estados e tempos continuam disponíveis.</span>
    </p>
  );
}

export function RunSteps({ steps, open }: { steps: StepView[]; open?: string | null }) {
  if (!steps.length) return <p className="muted">Nenhum bloco foi iniciado ainda.</p>;
  return (
    <ol className="timeline">
      {steps.map((step) => (
        <li key={step.nodeId} className={`step st-${step.status}`}>
          <div className="row between">
            <h3>{step.label}</h3>
            <StepBadge status={step.status} />
          </div>
          {step.status === 'skipped' ? (
            <p className="small muted">Este caminho não foi percorrido.</p>
          ) : (
            <>
              <p className="small muted">
                {formatDateTime(step.startedAt)}
                {step.startedAt && step.finishedAt
                  ? `, ${formatDuration(new Date(step.finishedAt).getTime() - new Date(step.startedAt).getTime())}`
                  : ''}
                {step.waitMs ? `, espera intencional de ${formatDuration(step.waitMs)}` : ''}
                {step.port ? `. Saiu por ${PORTS[step.port] ?? step.port}.` : ''}
              </p>
              {step.detail ? <Evaluated detail={step.detail} /> : null}
              {step.attempts.length ? (
                <ul className="attempts small" aria-label={`Tentativas de ${step.label}`}>
                  {step.attempts.map((attempt) => (
                    <li key={attempt.number}>
                      <strong>Tentativa {attempt.number}</strong>
                      <span>{OUTCOMES[attempt.outcome]}</span>
                      {attempt.httpStatus ? <span className="mono">HTTP {attempt.httpStatus}</span> : null}
                      <span>{formatDuration(attempt.durationMs)}</span>
                      {attempt.message ? <span className="muted">{attempt.message}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {step.error ? (
                <p className="error-text small">
                  {ERROR_CLASSES[step.error.errorClass] ?? step.error.errorClass}: {step.error.message}
                </p>
              ) : null}
              <details open={open === step.nodeId}>
                <summary className="small">Entrada, saída e detalhes (campos sensíveis mascarados)</summary>
                <div className="io">
                  <div>
                    <h4 className="small">Entrada</h4>
                    <JsonView value={step.input} label={`Entrada de ${step.label}`} />
                  </div>
                  <div>
                    <h4 className="small">Saída</h4>
                    <JsonView value={step.output} label={`Saída de ${step.label}`} />
                  </div>
                  {step.detail ? (
                    <div>
                      <h4 className="small">Detalhes</h4>
                      <JsonView value={step.detail} label={`Detalhes de ${step.label}`} />
                    </div>
                  ) : null}
                </div>
              </details>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
