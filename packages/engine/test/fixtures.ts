import type { FlowDocument, FlowEdge, FlowNode } from '../src';

export const node = (id: string, type: FlowNode['type'], config: Record<string, unknown> = {}): FlowNode => ({
  id,
  type,
  label: id,
  position: { x: 0, y: 0 },
  config,
});

export const edge = (source: string, sourcePort: string, target: string): FlowEdge => ({
  id: `${source}-${sourcePort}-${target}`,
  source,
  sourcePort,
  target,
  targetPort: 'in',
});

export const doc = (nodes: FlowNode[], edges: FlowEdge[]): FlowDocument => ({
  format: 'flowforge',
  schemaVersion: 1,
  id: 'fixture',
  name: 'Fixture',
  summary: '',
  category: 'Vendas',
  locale: 'pt-BR',
  nodes,
  edges,
});

/** Manual trigger, one condition and two durable record destinations. */
export const thresholdFlow = (limit = 50000): FlowDocument =>
  doc(
    [
      node('start', 'trigger.manual'),
      node('check', 'flow.if', { path: 'totalCentavos', op: 'gte', value: limit }),
      node('review', 'action.record', { list: 'revisao' }),
      node('normal', 'action.record', { list: 'normal' }),
    ],
    [edge('start', 'out', 'check'), edge('check', 'true', 'review'), edge('check', 'false', 'normal')],
  );
