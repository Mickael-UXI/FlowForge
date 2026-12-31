import type { FlowNode, NodeType } from './types';

export type BlockCategory = 'Gatilhos' | 'Lógica' | 'Dados' | 'Ações';

export interface PortDefinition {
  id: string;
  label: string;
  /** A required port must be connected before the flow can be published. */
  required: boolean;
}

export interface BlockDefinition {
  type: NodeType;
  label: string;
  description: string;
  category: BlockCategory;
  keywords: string[];
  defaults: () => Record<string, unknown>;
  /** Config keys that may be exported. Anything else is dropped. */
  exportable: string[];
}

export const BLOCKS: Record<NodeType, BlockDefinition> = {
  'trigger.manual': {
    type: 'trigger.manual',
    label: 'Iniciar manualmente',
    description: 'Começa quando você clica em testar ou executar, com os dados que informar.',
    category: 'Gatilhos',
    keywords: ['manual', 'botão', 'testar', 'começo'],
    defaults: () => ({ sample: { exemplo: true } }),
    exportable: [],
  },
  'trigger.webhook': {
    type: 'trigger.webhook',
    label: 'Receber evento',
    description: 'Começa quando outro sistema envia um evento assinado (webhook).',
    category: 'Gatilhos',
    keywords: ['webhook', 'evento', 'pedido', 'integração'],
    defaults: () => ({ event: 'pedido.criado', sample: {} }),
    exportable: ['event'],
  },
  'trigger.schedule': {
    type: 'trigger.schedule',
    label: 'No horário',
    description: 'Começa em dias e horários definidos, no fuso escolhido.',
    category: 'Gatilhos',
    keywords: ['agenda', 'horário', 'cron', 'diário', 'semanal'],
    defaults: () => ({ cron: '0 9 * * 1-5', timezone: 'America/Sao_Paulo', missed: 'skip', overlap: 'skip' }),
    exportable: ['cron', 'timezone', 'missed', 'overlap'],
  },
  'action.http': {
    type: 'action.http',
    label: 'Chamar uma API',
    description: 'Envia uma requisição HTTP por uma conexão salva e guarda a resposta.',
    category: 'Ações',
    keywords: ['http', 'api', 'requisição', 'integração', 'rest'],
    defaults: () => ({ connectionKey: 'demo', method: 'GET', path: '/status', as: 'resposta' }),
    exportable: ['connectionKey', 'method', 'path', 'query', 'headers', 'body', 'as', 'timeoutMs', 'maxAttempts', 'baseDelayMs'],
  },
  'action.record': {
    type: 'action.record',
    label: 'Guardar registro',
    description: 'Salva os dados atuais em uma lista do workspace.',
    category: 'Ações',
    keywords: ['salvar', 'lista', 'registro', 'guardar'],
    defaults: () => ({ list: 'entradas' }),
    exportable: ['list'],
  },
  'data.map': {
    type: 'data.map',
    label: 'Selecionar campos',
    description: 'Mantém só os campos escolhidos, com os nomes que você quiser.',
    category: 'Dados',
    keywords: ['mapear', 'campos', 'transformar', 'renomear'],
    defaults: () => ({ fields: {} }),
    exportable: ['fields'],
  },
  'flow.if': {
    type: 'flow.if',
    label: 'Condição',
    description: 'Segue por Sim ou Não conforme um campo.',
    category: 'Lógica',
    keywords: ['se', 'condição', 'decisão', 'comparar', 'ramificação'],
    defaults: () => ({ path: '', op: 'eq', value: '' }),
    exportable: ['path', 'op', 'value'],
  },
  'flow.switch': {
    type: 'flow.switch',
    label: 'Escolher caso',
    description: 'Escolhe uma saída pelo valor exato de um campo, ou Outra opção.',
    category: 'Lógica',
    keywords: ['switch', 'casos', 'origem', 'categoria', 'ramificação'],
    defaults: () => ({ path: '', cases: [{ value: 'site', port: 'caso-1' }] }),
    exportable: ['path', 'cases'],
  },
  'flow.wait': {
    type: 'flow.wait',
    label: 'Aguardar',
    description: 'Pausa a execução por um tempo, mesmo que o servidor reinicie.',
    category: 'Lógica',
    keywords: ['esperar', 'pausa', 'atraso', 'depois'],
    defaults: () => ({ seconds: 60 }),
    exportable: ['seconds'],
  },
};

export const BLOCK_CATEGORIES: BlockCategory[] = ['Gatilhos', 'Lógica', 'Dados', 'Ações'];

export const isTrigger = (type: NodeType): boolean => type.startsWith('trigger.');
export const isAction = (type: NodeType): boolean => type.startsWith('action.');

const ERROR_PORT: PortDefinition = { id: 'error', label: 'Erro', required: false };

export function outputPorts(node: Pick<FlowNode, 'type' | 'config'>): PortDefinition[] {
  switch (node.type) {
    case 'trigger.manual':
    case 'trigger.webhook':
    case 'trigger.schedule':
    case 'flow.wait':
      return [{ id: 'out', label: 'Seguir', required: true }];
    case 'action.http':
    case 'action.record':
      return [{ id: 'out', label: 'Seguir', required: false }, ERROR_PORT];
    case 'data.map':
      return [{ id: 'out', label: 'Seguir', required: true }, ERROR_PORT];
    case 'flow.if':
      return [{ id: 'true', label: 'Sim', required: true }, { id: 'false', label: 'Não', required: true }, ERROR_PORT];
    case 'flow.switch': {
      const cases = Array.isArray(node.config.cases) ? (node.config.cases as { value?: unknown; port?: unknown }[]) : [];
      const ports = cases
        .filter((item) => typeof item?.port === 'string' && item.port !== 'default' && item.port !== 'error')
        .map((item) => ({ id: item.port as string, label: String(item.value ?? item.port), required: true }));
      return [...ports, { id: 'default', label: 'Outra opção', required: true }, ERROR_PORT];
    }
  }
}
