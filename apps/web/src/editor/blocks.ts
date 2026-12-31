import { BLOCKS, type FlowNode, type NodeType, type Operator } from '@flowforge/engine';
import {
  Braces,
  CalendarClock,
  Database,
  Globe,
  MousePointerClick,
  Radio,
  Signpost,
  Split,
  Timer,
  type LucideIcon,
} from 'lucide-react';

export const BLOCK_ICONS: Record<NodeType, LucideIcon> = {
  'trigger.manual': MousePointerClick,
  'trigger.webhook': Radio,
  'trigger.schedule': CalendarClock,
  'action.http': Globe,
  'data.map': Braces,
  'flow.if': Split,
  'flow.switch': Signpost,
  'flow.wait': Timer,
  'action.record': Database,
};

export const OPERATOR_LABELS: Record<Operator, string> = {
  eq: 'é igual a',
  neq: 'é diferente de',
  gt: 'é maior que',
  gte: 'é maior ou igual a',
  lt: 'é menor que',
  lte: 'é menor ou igual a',
  contains: 'contém',
  exists: 'existe',
};

const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value ?? ''));

/** One line under the block name, saying what it is set to do. */
export function blockSummary(node: FlowNode): string {
  const config = node.config;
  switch (node.type) {
    case 'trigger.manual':
      return 'Com os dados informados';
    case 'trigger.webhook':
      return `Evento ${text(config.event)}`;
    case 'trigger.schedule':
      return `${text(config.cron)} em ${text(config.timezone)}`;
    case 'action.http':
      return `${text(config.method)} ${text(config.path)}`;
    case 'data.map':
      return `${Object.keys((config.fields as object) ?? {}).length} campo(s)`;
    case 'flow.if':
      return config.path ? `${text(config.path)} ${OPERATOR_LABELS[config.op as Operator] ?? ''} ${config.op === 'exists' ? '' : text(config.value)}` : 'Escolha o campo';
    case 'flow.switch':
      return config.path ? `Pelo valor de ${text(config.path)}` : 'Escolha o campo';
    case 'flow.wait':
      return `${text(config.seconds)} segundo(s)`;
    case 'action.record':
      return `Lista ${text(config.list)}`;
  }
}

export const blockName = (type: NodeType) => BLOCKS[type].label;

const FAVORITES_KEY = 'flowforge:favorites';

export function readFavorites(): NodeType[] {
  try {
    return (JSON.parse(window.localStorage.getItem(FAVORITES_KEY) ?? '[]') as string[]).filter((type): type is NodeType => type in BLOCKS);
  } catch {
    return [];
  }
}

export function writeFavorites(favorites: NodeType[]) {
  window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
}
