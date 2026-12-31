'use client';

import {
  isAction,
  isTrigger,
  type FlowDetail,
  type FlowDocument,
  type Issue,
  type PublishResponse,
  type ValidateResponse,
  type VersionSummary,
} from '@flowforge/engine';
import Link from 'next/link';
import { useState } from 'react';
import { api, ApiFailure } from '@/lib/api';
import { formatDateTime, intentKey } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { FlowPreview } from '@/ui/FlowPreview';
import { JsonView } from '@/ui/JsonView';
import { Modal } from '@/ui/Modal';
import { ErrorState, Loading } from '@/ui/States';
import { blockName, blockSummary } from './blocks';
import { diffDocuments } from './diff';
import { JsonField } from './fields';
import type { Conflict, Draft } from './useDraft';

interface Common {
  flow: FlowDetail;
  onClose: () => void;
}

function IssueList({ issues, onGo }: { issues: Issue[]; onGo?: (issue: Issue) => void }) {
  return (
    <ul className="issues">
      {issues.map((issue, index) => (
        <li key={`${issue.code}:${issue.nodeId ?? ''}:${issue.field ?? issue.port ?? index}`}>
          {onGo && issue.nodeId ? (
            <button type="button" className="link-button" onClick={() => onGo(issue)}>
              {issue.message}
            </button>
          ) : (
            issue.message
          )}
        </li>
      ))}
    </ul>
  );
}

export function IssuesDialog({ issues, onGo, onClose }: { issues: Issue[]; onGo: (issue: Issue) => void; onClose: () => void }) {
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  return (
    <Modal title="Problemas do fluxo" onClose={onClose}>
      {issues.length ? null : <p>Nenhum problema encontrado.</p>}
      {errors.length ? (
        <>
          <h3>Impedem a publicação</h3>
          <IssueList issues={errors} onGo={onGo} />
        </>
      ) : null}
      {warnings.length ? (
        <>
          <h3>Avisos</h3>
          <IssueList issues={warnings} onGo={onGo} />
        </>
      ) : null}
    </Modal>
  );
}

export function TestDialog({
  flow,
  document,
  demo,
  save,
  onStarted,
  onGo,
  onClose,
}: Common & { document: FlowDocument; demo: boolean; save: Draft['save']; onStarted: (runId: string) => void; onGo: (issue: Issue) => void }) {
  const trigger = document.nodes.find((node) => isTrigger(node.type));
  const [input, setInput] = useState<Record<string, unknown>>((trigger?.config.sample as Record<string, unknown>) ?? {});
  const scenarios = useResource<{ scenarios: { id: string; label: string }[] }>(demo ? '/v1/demo' : null);
  const [scenario, setScenario] = useState('');
  const [problem, setProblem] = useState<{ message: string; issues: Issue[] } | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per opening of the dialog, so a double click starts a single run.
  const [key, setKey] = useState(intentKey);

  const start = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (!(await save())) throw new ApiFailure(0, 'unsaved', 'Salve o rascunho antes de testar.', undefined);
      const { runId } = await api<{ runId: string }>(`/v1/workflows/${flow.id}/runs`, {
        method: 'POST',
        body: { target: 'draft', input, intentKey: key, ...(scenario ? { demoScenario: scenario } : {}) },
      });
      setKey(intentKey());
      onStarted(runId);
    } catch (error) {
      const failure = error as ApiFailure;
      setProblem({ message: failure.message, issues: (failure.details as ValidateResponse | undefined)?.errors ?? [] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Testar rascunho" onClose={onClose}>
      <p className="notice tone-warning">
        <span>
          <strong>Modo de teste.</strong> As chamadas de API acontecem de verdade na conexão escolhida; os registros ficam marcados como
          teste, separados dos publicados.
        </span>
      </p>
      <JsonField name="input" label="Dados de entrada" value={input} onChange={setInput} />
      {scenarios.data ? (
        <label className="field">
          <span>Comportamento da API de demonstração</span>
          <select className="input" value={scenario} onChange={(event) => setScenario(event.target.value)}>
            <option value="">Padrão</option>
            {scenarios.data.scenarios.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {problem ? (
        <div className="notice tone-error" role="alert">
          <div className="stack">
            <p>{problem.message}</p>
            <IssueList issues={problem.issues} onGo={onGo} />
          </div>
        </div>
      ) : null}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start()}>
        {busy ? 'Iniciando…' : 'Executar teste'}
      </button>
    </Modal>
  );
}

export function PublishDialog({
  flow,
  document,
  draft,
  onPublished,
  onGo,
  onClose,
}: Common & { document: FlowDocument; draft: Draft; onPublished: (result: PublishResponse) => void; onGo: (issue: Issue) => void }) {
  const [result, setResult] = useState<PublishResponse | null>(null);
  const [problem, setProblem] = useState<{ message: string; issues: Issue[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const actions = document.nodes.filter((node) => isAction(node.type));

  const publish = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (!(await draft.save())) throw new ApiFailure(0, 'unsaved', 'Não foi possível salvar o rascunho.', undefined);
      const response = await api<PublishResponse>(`/v1/workflows/${flow.id}/publish`, {
        method: 'POST',
        body: { expectedRevision: draft.revision() },
      });
      setResult(response);
      onPublished(response);
    } catch (error) {
      const failure = error as ApiFailure;
      setProblem({ message: failure.message, issues: (failure.details as ValidateResponse | undefined)?.errors ?? [] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={result ? `Versão v${result.number} publicada` : 'Publicar fluxo'} onClose={onClose}>
      {result ? (
        <div className="stack">
          <p>Novas execuções usam a v{result.number}. Execuções em andamento continuam na versão em que começaram.</p>
          {result.webhook ? (
            <>
              <label className="field">
                <span>Endereço do webhook</span>
                <input className="input mono" readOnly value={result.webhook.url} />
              </label>
              {result.webhook.secret ? (
                <label className="field">
                  <span>Segredo de assinatura (mostrado só agora)</span>
                  <input className="input mono" readOnly value={result.webhook.secret} />
                </label>
              ) : (
                <p className="small muted">O segredo de assinatura continua o mesmo.</p>
              )}
            </>
          ) : null}
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Entendi
          </button>
        </div>
      ) : (
        <div className="stack">
          {actions.length ? (
            <>
              <p>Depois de publicado, este fluxo pode executar sozinho estas ações:</p>
              <ul>
                {actions.map((node) => (
                  <li key={node.id}>
                    <strong>{node.label}</strong>: {blockName(node.type)}, {blockSummary(node)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Este fluxo não executa ações externas.</p>
          )}
          {problem ? (
            <div className="notice tone-error" role="alert">
              <div className="stack">
                <p>{problem.message}</p>
                <IssueList issues={problem.issues} onGo={onGo} />
              </div>
            </div>
          ) : null}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void publish()}>
            {busy ? 'Publicando…' : 'Publicar versão'}
          </button>
        </div>
      )}
    </Modal>
  );
}

export function VersionsDialog({ flow, canRestore, onRestored, onClose }: Common & { canRestore: boolean; onRestored: (flow: FlowDetail) => void }) {
  const versions = useResource<{ items: VersionSummary[] }>(`/v1/workflows/${flow.id}/versions`);
  const [number, setNumber] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  const version = useResource<{ number: number; document: FlowDocument }>(number ? `/v1/workflows/${flow.id}/versions/${number}` : null);

  return (
    <Modal title="Versões publicadas" onClose={onClose} wide>
      {versions.loading ? <Loading /> : null}
      {versions.error ? <ErrorState error={versions.error} onRetry={versions.reload} /> : null}
      {versions.data && !versions.data.items.length ? <p className="muted">Nenhuma versão publicada ainda.</p> : null}
      <ul className="stack">
        {versions.data?.items.map((item) => (
          <li key={item.number} className="row between">
            <span>
              <strong>v{item.number}</strong> {item.active ? '(ativa)' : ''} {formatDateTime(item.publishedAt)}
              {item.publishedBy ? ` por ${item.publishedBy}` : ''}, {item.blocks} blocos
            </span>
            <button type="button" className="btn" aria-pressed={number === item.number} onClick={() => setNumber(item.number)}>
              Ver v{item.number}
            </button>
          </li>
        ))}
      </ul>
      {version.data && version.data.number === number ? (
        <div className="stack">
          <FlowPreview document={version.data.document} />
          <ul className="small">
            {version.data.document.nodes.map((node) => (
              <li key={node.id}>
                <strong>{node.label}</strong>: {blockSummary(node)}
              </li>
            ))}
          </ul>
          {canRestore ? (
            <>
              <p className="small muted">Restaurar copia esta versão para o rascunho. A versão ativa só muda quando você publicar.</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  api<FlowDetail>(`/v1/workflows/${flow.id}/versions/${number}/restore`, { method: 'POST' }).then(
                    onRestored,
                    (failure: ApiFailure) => setProblem(failure.message),
                  )
                }
              >
                Restaurar v{number} como rascunho
              </button>
            </>
          ) : null}
          {problem ? <p className="error-text">{problem}</p> : null}
        </div>
      ) : null}
    </Modal>
  );
}

export function ConflictDialog({
  conflict,
  draft,
  onCopy,
  onClose,
}: {
  conflict: Conflict;
  draft: Draft;
  onCopy: () => void;
  onClose: () => void;
}) {
  const difference = diffDocuments(conflict.document, draft.document);
  const lines = [
    difference.renamed ? `Nome: "${conflict.document.name}" na outra versão, "${draft.document.name}" aqui.` : '',
    difference.added.length ? `Só aqui: ${difference.added.join(', ')}.` : '',
    difference.removed.length ? `Só na outra versão: ${difference.removed.join(', ')}.` : '',
    difference.changed.length ? `Configurados de forma diferente: ${difference.changed.join(', ')}.` : '',
    difference.links ? `${difference.links} ligação(ões) diferentes.` : '',
  ].filter(Boolean);
  return (
    <Modal title="Este fluxo foi alterado em outro lugar" onClose={onClose}>
      <p>Seu rascunho continua aqui. Nada foi sobrescrito.</p>
      <h3>Diferenças</h3>
      <ul>{lines.length ? lines.map((line) => <li key={line}>{line}</li>) : <li>Apenas a posição dos blocos mudou.</li>}</ul>
      <div className="stack">
        <button type="button" className="btn btn-primary" onClick={onCopy}>
          Guardar o meu como uma cópia
        </button>
        <button type="button" className="btn" onClick={() => draft.adopt(conflict.document, conflict.revision)}>
          Carregar a outra versão (descarta o meu)
        </button>
        <button type="button" className="btn btn-danger" onClick={() => void draft.overwrite()}>
          Substituir a outra pela minha
        </button>
      </div>
    </Modal>
  );
}

/** Sends a signed event to this flow, the way an outside system would. */
export function EmitDialog({ flow, sample, onRun, onClose }: Common & { sample: Record<string, unknown>; onRun: (runId: string) => void }) {
  const [payload, setPayload] = useState(sample);
  const [eventId, setEventId] = useState('');
  const [response, setResponse] = useState<{ runId?: string; duplicate?: boolean; eventId: string } | null>(null);
  const [problem, setProblem] = useState('');

  const send = (id: string) =>
    api<{ runId?: string; duplicate?: boolean; eventId: string }>(`/v1/workflows/${flow.id}/emit-test-event`, {
      method: 'POST',
      body: { payload, ...(id ? { eventId: id } : {}) },
    }).then(
      (result) => {
        setResponse(result);
        setEventId(result.eventId);
        setProblem('');
        if (result.runId) onRun(result.runId);
      },
      (failure: ApiFailure) => setProblem(failure.message),
    );

  return (
    <Modal title="Emitir evento de teste" onClose={onClose}>
      <p className="small muted">
        O evento é assinado aqui e verificado como o de um sistema externo. Ele dispara a versão publicada, não o rascunho.
      </p>
      <JsonField name="payload" label="Corpo do evento" value={payload} onChange={setPayload} />
      <div className="row">
        <button type="button" className="btn btn-primary" onClick={() => void send('')}>
          Enviar evento novo
        </button>
        {eventId ? (
          <button type="button" className="btn" onClick={() => void send(eventId)}>
            Reenviar o mesmo evento
          </button>
        ) : null}
      </div>
      {problem ? (
        <p className="error-text" role="alert">
          {problem}
        </p>
      ) : null}
      {response ? (
        <div className="notice" role="status">
          <div>
            <p>{response.duplicate ? 'Entrega repetida: nenhuma execução nova foi criada.' : 'Evento aceito.'}</p>
            {response.runId ? <Link href={`/app/runs/${response.runId}`}>Abrir a execução</Link> : null}
            <JsonView value={response} label="Resposta do webhook" />
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
