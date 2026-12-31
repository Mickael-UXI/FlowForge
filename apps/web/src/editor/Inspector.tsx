'use client';

import {
  BLOCKS,
  evaluateNode,
  isTrigger,
  listFields,
  outputPorts,
  type FlowDocument,
  type FlowNode,
  type Issue,
  type JsonObject,
  type StepView,
} from '@flowforge/engine';
import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { JsonView } from '@/ui/JsonView';
import { RunSteps } from '@/ui/RunSteps';
import { ConfigForm, PortLinks } from './ConfigForm';

export const INSPECTOR_TABS = { config: 'Configuração', input: 'Entrada', output: 'Saída', errors: 'Erros' } as const;
export type InspectorTab = keyof typeof INSPECTOR_TABS;

interface Props {
  document: FlowDocument;
  node: FlowNode | undefined;
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  change: (update: (document: FlowDocument) => FlowDocument, key?: string) => void;
  issues: Issue[];
  step: StepView | undefined;
  disabled: boolean;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
}

/** What reaches a block: the last test if there is one, otherwise the trigger's example. */
function sampleFor(document: FlowDocument, step: StepView | undefined): { data: unknown; origin: string } {
  if (step?.input) return { data: step.input, origin: 'Última execução acompanhada' };
  const trigger = document.nodes.find((node) => isTrigger(node.type));
  const sample = trigger?.config.sample;
  return sample
    ? { data: sample, origin: 'Exemplo do gatilho. Blocos anteriores podem acrescentar ou trocar campos; teste para ver o valor real.' }
    : { data: {}, origin: 'Sem exemplo. Defina os dados de exemplo no gatilho ou execute um teste.' };
}

function Preview({ node, sample }: { node: FlowNode; sample: unknown }) {
  const [request, setRequest] = useState<unknown>(null);
  const [problem, setProblem] = useState('');
  if (node.type === 'action.http') {
    return (
      <div className="stack">
        <button
          type="button"
          className="btn"
          onClick={() =>
            api('/v1/connections/preview', { method: 'POST', body: { node, sample } }).then(
              (result) => {
                setRequest(result);
                setProblem('');
              },
              (failure: ApiFailure) => setProblem(failure.message),
            )
          }
        >
          Ver a requisição com o exemplo
        </button>
        <p className="small muted">Nada é enviado. Credenciais aparecem mascaradas.</p>
        {problem ? <p className="error-text small">{problem}</p> : null}
        {request ? <JsonView value={request} label="Requisição prevista" /> : null}
      </div>
    );
  }
  const outcome = evaluateNode(node, (sample ?? {}) as JsonObject);
  if (outcome.kind === 'fail') return <p className="notice">{outcome.message}</p>;
  const port = outcome.kind === 'route' ? outputPorts(node).find((item) => item.id === outcome.port)?.label : null;
  return (
    <div className="stack">
      {port && (node.type === 'flow.if' || node.type === 'flow.switch') ? (
        <p className="notice">
          Com este exemplo, o fluxo sai por <strong>{port}</strong>.
        </p>
      ) : null}
      <JsonView value={outcome.kind === 'record' ? outcome.value : outcome.data} label="Saída prevista" />
    </div>
  );
}

export function Inspector({ document, node, tab, onTab, change, issues, step, disabled, onDelete, onDuplicate }: Props) {
  if (!node) {
    return (
      <div className="panel-body stack">
        <p className="muted">Selecione um bloco para configurar.</p>
        <label className="field">
          <span>Descrição do fluxo</span>
          <textarea
            className="input"
            rows={3}
            maxLength={500}
            value={document.summary}
            disabled={disabled}
            onChange={(event) => change((current) => ({ ...current, summary: event.target.value }), 'summary')}
          />
        </label>
      </div>
    );
  }
  const own = issues.filter((issue) => issue.nodeId === node.id);
  const errors = {
    get: (field: string) => own.find((issue) => issue.field === field || issue.field === `config.${field}`)?.message,
  };
  const sample = sampleFor(document, step);

  return (
    <div className="inspector">
      <div className="tabs" role="tablist" aria-label="Propriedades do bloco">
        {(Object.keys(INSPECTOR_TABS) as InspectorTab[]).map((id) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="inspector-panel" onClick={() => onTab(id)}>
            {INSPECTOR_TABS[id]}
            {id === 'errors' && own.length ? ` (${own.length})` : ''}
          </button>
        ))}
      </div>
      <div className="panel-body stack" role="tabpanel" id="inspector-panel" aria-labelledby={`tab-${tab}`}>
        {tab === 'config' ? (
          <>
            <p className="small muted">{BLOCKS[node.type].description}</p>
            <label className="field">
              <span>Nome do bloco</span>
              <input
                className="input"
                data-field="label"
                value={node.label}
                maxLength={80}
                disabled={disabled}
                onChange={(event) =>
                  change(
                    (current) => ({
                      ...current,
                      nodes: current.nodes.map((item) => (item.id === node.id ? { ...item, label: event.target.value } : item)),
                    }),
                    `${node.id}:label`,
                  )
                }
              />
            </label>
            <ConfigForm key={node.id} document={document} node={node} change={change} errors={errors} sample={sample.data} disabled={disabled} />
            <PortLinks document={document} node={node} change={change} disabled={disabled} />
            {disabled ? null : (
              <div className="row">
                {isTrigger(node.type) ? null : (
                  <button type="button" className="btn" onClick={() => onDuplicate(node.id)}>
                    <Copy size={16} aria-hidden="true" />
                    Duplicar
                  </button>
                )}
                <button type="button" className="btn btn-danger" onClick={() => onDelete(node.id)}>
                  <Trash2 size={16} aria-hidden="true" />
                  Excluir bloco
                </button>
              </div>
            )}
          </>
        ) : null}
        {tab === 'input' ? (
          <>
            <p className="small muted">Origem: {sample.origin}</p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Campo</th>
                    <th scope="col">Tipo</th>
                    <th scope="col">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {listFields(sample.data).map((field) => (
                    <tr key={field.path}>
                      <td className="mono">{field.path}</td>
                      <td>{field.type}</td>
                      <td className="mono clip">{JSON.stringify(field.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
        {tab === 'output' ? (
          step && step.status !== 'skipped' ? (
            <>
              <p className="small muted">Da última execução acompanhada.</p>
              <RunSteps steps={[step]} open={step.nodeId} />
            </>
          ) : (
            <Preview key={`${node.id}:${JSON.stringify(node.config)}`} node={node} sample={sample.data} />
          )
        ) : null}
        {tab === 'errors' ? (
          <>
            {own.length ? (
              <ul className="stack">
                {own.map((issue) => (
                  <li key={`${issue.code}:${issue.field ?? issue.port ?? ''}`} className={issue.severity === 'error' ? 'error-text' : undefined}>
                    {issue.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nenhum problema de configuração neste bloco.</p>
            )}
            {step?.error ? <p className="error-text">Na última execução: {step.error.message}</p> : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
