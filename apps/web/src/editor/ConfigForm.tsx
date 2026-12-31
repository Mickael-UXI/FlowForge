'use client';

import {
  checkConnection,
  connect,
  HTTP_METHODS,
  OPERATORS,
  outputPorts,
  removeEdges,
  type ConnectionSummary,
  type FlowDocument,
  type FlowNode,
  type Operator,
} from '@flowforge/engine';
import { Plus, Trash2 } from 'lucide-react';
import { useResource } from '@/lib/resource';
import { OPERATOR_LABELS } from './blocks';
import { FieldError, JsonField, PairsField, PathField, type FieldErrors } from './fields';
import { SchedulePicker } from './SchedulePicker';

type Change = (update: (document: FlowDocument) => FlowDocument, key?: string) => void;

interface Props {
  document: FlowDocument;
  node: FlowNode;
  change: Change;
  errors: FieldErrors;
  /** Data that reaches this block in the example or last test. */
  sample: unknown;
  disabled: boolean;
}

/** Replaces the config of a block, warning before links are lost. */
function patchNode(change: Change, document: FlowDocument, node: FlowNode, config: Record<string, unknown>, key: string) {
  const next: FlowNode = { ...node, config };
  const ports = new Set(outputPorts(next).map((port) => port.id));
  const lost = document.edges.filter((edge) => edge.source === node.id && !ports.has(edge.sourcePort));
  if (lost.length && !window.confirm(`Esta mudança remove uma saída e desfaz ${lost.length} ligação(ões). Continuar?`)) return;
  change(
    (current) =>
      removeEdges(
        { ...current, nodes: current.nodes.map((item) => (item.id === node.id ? next : item)) },
        lost.map((edge) => edge.id),
      ),
    `${node.id}:${key}`,
  );
}

const VALUE_TYPES = { string: 'Texto', number: 'Número', boolean: 'Verdadeiro ou falso', null: 'Nulo' } as const;
type ValueType = keyof typeof VALUE_TYPES;

const typeOf = (value: unknown): ValueType =>
  value === null ? 'null' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string';

const convert = (value: unknown, type: ValueType) => {
  if (type === 'null') return null;
  if (type === 'boolean') return value === true || value === 'true';
  if (type === 'number') return Number(value) || 0;
  return value === null ? '' : String(value);
};

/** A comparison value with its type, so "0", 0, false and null stay different. */
function ValueField({
  value,
  onChange,
  name,
  error,
  disabled,
  label = 'Valor',
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  name: string;
  error?: string;
  disabled: boolean;
  label?: string;
}) {
  const type = typeOf(value);
  return (
    <div className="pair">
      <label className="field">
        <span>Tipo</span>
        <select className="input" value={type} disabled={disabled} onChange={(event) => onChange(convert(value, event.target.value as ValueType))}>
          {Object.entries(VALUE_TYPES).map(([id, text]) => (
            <option key={id} value={id}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <label className="field grow">
        <span>{label}</span>
        {type === 'boolean' ? (
          <select className="input" data-field={name} value={String(value)} disabled={disabled} onChange={(event) => onChange(event.target.value === 'true')}>
            <option value="true">verdadeiro</option>
            <option value="false">falso</option>
          </select>
        ) : (
          <input
            className="input mono"
            data-field={name}
            type={type === 'number' ? 'number' : 'text'}
            value={type === 'null' ? '' : String(value ?? '')}
            disabled={disabled || type === 'null'}
            aria-invalid={Boolean(error)}
            onChange={(event) => onChange(type === 'number' ? (event.target.value === '' ? undefined : Number(event.target.value)) : event.target.value)}
          />
        )}
        <FieldError message={error} />
      </label>
    </div>
  );
}

function HttpForm({ node, set, errors, sample, disabled }: Omit<Props, 'document' | 'change'> & { set: (patch: Record<string, unknown>, key: string) => void }) {
  const connections = useResource<{ items: ConnectionSummary[] }>('/v1/connections');
  const config = node.config;
  const key = String(config.connectionKey ?? '');
  const known = connections.data?.items.some((item) => item.key === key);
  const selected = connections.data?.items.find((item) => item.key === key);
  const number = (name: 'timeoutMs' | 'maxAttempts' | 'baseDelayMs', label: string, placeholder: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        type="number"
        data-field={name}
        placeholder={placeholder}
        value={config[name] === undefined ? '' : String(config[name])}
        disabled={disabled}
        onChange={(event) => set({ [name]: event.target.value === '' ? undefined : Number(event.target.value) }, name)}
      />
      <FieldError message={errors.get(name)} />
    </label>
  );
  return (
    <>
      <label className="field">
        <span>Conexão</span>
        <select
          className="input"
          data-field="connectionKey"
          value={key}
          disabled={disabled}
          onChange={(event) => set({ connectionKey: event.target.value }, 'connectionKey')}
        >
          {known ? null : <option value={key}>{key ? `${key} (não configurada)` : 'Escolha'}</option>}
          {connections.data?.items.map((item) => (
            <option key={item.id} value={item.key}>
              {item.name}
              {item.status === 'ready' ? '' : item.status === 'revoked' ? ' (revogada)' : ' (configuração pendente)'}
            </option>
          ))}
        </select>
        <small>{selected ? selected.baseUrl : 'Crie conexões em "Conexões" para chamar outras APIs.'}</small>
        <FieldError message={errors.get('connectionKey')} />
      </label>
      <div className="pair">
        <label className="field">
          <span>Método</span>
          <select className="input" value={String(config.method)} disabled={disabled} onChange={(event) => set({ method: event.target.value }, 'method')}>
            {HTTP_METHODS.map((method) => (
              <option key={method}>{method}</option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Caminho</span>
          <input
            className="input mono"
            data-field="path"
            value={String(config.path ?? '')}
            disabled={disabled}
            aria-invalid={Boolean(errors.get('path'))}
            onChange={(event) => set({ path: event.target.value }, 'path')}
          />
          <FieldError message={errors.get('path')} />
        </label>
      </div>
      <PairsField
        legend="Corpo da requisição"
        name="body"
        keyLabel="Campo enviado"
        valueLabel="Campo dos dados"
        suggestions={sample}
        value={config.body as Record<string, string> | undefined}
        disabled={disabled}
        error={errors.get('body')}
        onChange={(body) => set({ body: Object.keys(body).length ? body : undefined }, 'body')}
      />
      <PairsField
        legend="Parâmetros da URL"
        name="query"
        keyLabel="Parâmetro"
        valueLabel="Campo dos dados"
        suggestions={sample}
        value={config.query as Record<string, string> | undefined}
        disabled={disabled}
        error={errors.get('query')}
        onChange={(query) => set({ query: Object.keys(query).length ? query : undefined }, 'query')}
      />
      <label className="field">
        <span>Guardar a resposta em</span>
        <input className="input mono" data-field="as" value={String(config.as ?? '')} disabled={disabled} onChange={(event) => set({ as: event.target.value }, 'as')} />
        <small>
          A resposta fica em <code>{String(config.as ?? '')}</code> e o status em <code>{String(config.as ?? '')}Meta.status</code>.
        </small>
        <FieldError message={errors.get('as')} />
      </label>
      <details>
        <summary>Cabeçalhos, tempo limite e tentativas</summary>
        <div className="stack">
          <PairsField
            legend="Cabeçalhos públicos (autenticação fica na conexão)"
            name="headers"
            keyLabel="Cabeçalho"
            valueLabel="Valor"
            value={config.headers as Record<string, string> | undefined}
            disabled={disabled}
            error={errors.get('headers')}
            onChange={(headers) => set({ headers: Object.keys(headers).length ? headers : undefined }, 'headers')}
          />
          {number('timeoutMs', 'Tempo limite (ms)', '10000')}
          {number('maxAttempts', 'Máximo de tentativas', '3')}
          {number('baseDelayMs', 'Primeira espera entre tentativas (ms)', '1000')}
          <p className="small muted">
            Só falhas temporárias são repetidas. Escritas só são repetidas quando a conexão aceita chave de idempotência.
          </p>
        </div>
      </details>
    </>
  );
}

export function ConfigForm({ document, node, change, errors, sample, disabled }: Props) {
  const config = node.config;
  const set = (patch: Record<string, unknown>, key: string) => {
    const next = { ...config, ...patch };
    for (const name of Object.keys(next)) if (next[name] === undefined) delete next[name];
    patchNode(change, document, node, next, key);
  };
  const shared = { node, set, errors, sample, disabled };

  switch (node.type) {
    case 'trigger.manual':
      return (
        <JsonField name="sample" label="Dados de exemplo" value={config.sample} disabled={disabled} onChange={(value) => set({ sample: value }, 'sample')} help="Usados quando você testa o fluxo." />
      );
    case 'trigger.webhook':
      return (
        <>
          <label className="field">
            <span>Nome do evento</span>
            <input className="input mono" data-field="event" value={String(config.event ?? '')} disabled={disabled} onChange={(event) => set({ event: event.target.value }, 'event')} />
            <FieldError message={errors.get('event')} />
          </label>
          <JsonField name="sample" label="Exemplo de evento" value={config.sample} disabled={disabled} onChange={(value) => set({ sample: value }, 'sample')} help="O endereço e o segredo aparecem ao publicar." />
        </>
      );
    case 'trigger.schedule':
      return <SchedulePicker config={config} set={set} errors={errors} disabled={disabled} />;
    case 'action.http':
      return <HttpForm {...shared} />;
    case 'action.record':
      return (
        <label className="field">
          <span>Lista de destino</span>
          <input className="input mono" data-field="list" value={String(config.list ?? '')} disabled={disabled} onChange={(event) => set({ list: event.target.value }, 'list')} />
          <small>Os registros aparecem em "Registros". Testes ficam separados das execuções publicadas.</small>
          <FieldError message={errors.get('list')} />
        </label>
      );
    case 'data.map':
      return (
        <PairsField
          legend="Campos mantidos"
          name="fields"
          keyLabel="Nome novo"
          valueLabel="Campo de origem"
          suggestions={sample}
          value={config.fields as Record<string, string>}
          disabled={disabled}
          error={errors.get('fields')}
          onChange={(fields) => set({ fields }, 'fields')}
        />
      );
    case 'flow.wait':
      return (
        <label className="field">
          <span>Segundos de espera</span>
          <input
            className="input"
            type="number"
            min={1}
            data-field="seconds"
            value={config.seconds === undefined ? '' : String(config.seconds)}
            disabled={disabled}
            onChange={(event) => set({ seconds: event.target.value === '' ? undefined : Number(event.target.value) }, 'seconds')}
          />
          <FieldError message={errors.get('seconds')} />
        </label>
      );
    case 'flow.if': {
      const op = config.op as Operator;
      return (
        <>
          <PathField label="Campo" name="path" value={String(config.path ?? '')} sample={sample} disabled={disabled} error={errors.get('path')} onChange={(path) => set({ path }, 'path')} />
          <label className="field">
            <span>Comparação</span>
            <select
              className="input"
              data-field="op"
              value={op}
              disabled={disabled}
              onChange={(event) => {
                const next = event.target.value as Operator;
                const numeric = ['gt', 'gte', 'lt', 'lte'].includes(next);
                set({ op: next, ...(numeric && typeof config.value !== 'number' ? { value: Number(config.value) || 0 } : {}) }, 'op');
              }}
            >
              {OPERATORS.map((item) => (
                <option key={item} value={item}>
                  {OPERATOR_LABELS[item]}
                </option>
              ))}
            </select>
          </label>
          {op === 'exists' ? null : (
            <>
              <ValueField value={config.value} name="value" disabled={disabled} error={errors.get('value')} onChange={(value) => set({ value }, 'value')} />
              <p className="small muted">A comparação inclui os tipos. Valores em dinheiro vêm em centavos: R$ 500,00 é 50000.</p>
            </>
          )}
        </>
      );
    }
    case 'flow.switch': {
      const cases = (config.cases ?? []) as { value: unknown; port: string }[];
      const update = (next: typeof cases, key: string) => set({ cases: next }, key);
      const nextPort = () => {
        let index = cases.length + 1;
        while (cases.some((item) => item.port === `caso-${index}`)) index += 1;
        return `caso-${index}`;
      };
      return (
        <>
          <PathField label="Campo" name="path" value={String(config.path ?? '')} sample={sample} disabled={disabled} error={errors.get('path')} onChange={(path) => set({ path }, 'path')} />
          <fieldset className="stack" data-field="cases" tabIndex={-1} disabled={disabled}>
            <legend>Casos (o que não bater segue por Outra opção)</legend>
            {cases.map((item, index) => (
              <div key={item.port} className="pair">
                <ValueField
                  label={`Caso ${index + 1}`}
                  value={item.value}
                  name={`cases.${index}.value`}
                  disabled={disabled}
                  error={errors.get(`cases.${index}.value`)}
                  onChange={(value) => update(cases.map((other, at) => (at === index ? { ...other, value } : other)), `case${index}`)}
                />
                <button type="button" className="btn btn-quiet btn-icon" onClick={() => update(cases.filter((_, at) => at !== index), 'cases')}>
                  <Trash2 size={16} aria-hidden="true" />
                  <span className="sr-only">Remover caso {index + 1}</span>
                </button>
              </div>
            ))}
            <button type="button" className="btn btn-quiet" onClick={() => update([...cases, { value: `opção ${cases.length + 1}`, port: nextPort() }], 'cases')}>
              <Plus size={16} aria-hidden="true" />
              Adicionar caso
            </button>
            <FieldError message={errors.get('cases')} />
          </fieldset>
        </>
      );
    }
  }
}

/** Links chosen from a menu, the keyboard and touch alternative to dragging. */
export function PortLinks({ document, node, change, disabled }: Pick<Props, 'document' | 'node' | 'change' | 'disabled'>) {
  const ports = outputPorts(node);
  return (
    <fieldset className="stack" disabled={disabled}>
      <legend>Ligações das saídas</legend>
      {ports.map((port) => {
        const edge = document.edges.find((item) => item.source === node.id && item.sourcePort === port.id);
        const without = edge ? removeEdges(document, [edge.id]) : document;
        return (
          <label key={port.id} className="field">
            <span>
              Saída {port.label}
              {port.required ? '' : ' (opcional)'}
            </span>
            <select
              className="input"
              data-field={`port:${port.id}`}
              value={edge?.target ?? ''}
              onChange={(event) => {
                const target = event.target.value;
                change((current) => {
                  const base = edge ? removeEdges(current, [edge.id]) : current;
                  return target ? connect(base, node.id, port.id, target) : base;
                });
              }}
            >
              <option value="">Sem ligação</option>
              {document.nodes
                .filter((other) => other.id === edge?.target || checkConnection(without, node.id, port.id, other.id).ok)
                .map((other) => (
                  <option key={other.id} value={other.id}>
                    {other.label}
                  </option>
                ))}
            </select>
          </label>
        );
      })}
    </fieldset>
  );
}
