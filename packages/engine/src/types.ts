export const NODE_TYPES = [
  'trigger.manual',
  'trigger.webhook',
  'trigger.schedule',
  'action.http',
  'data.map',
  'flow.if',
  'flow.switch',
  'flow.wait',
  'action.record',
] as const;

export type NodeType = (typeof NODE_TYPES)[number];

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface Position {
  x: number;
  y: number;
}

export interface FlowNode {
  id: string;
  type: NodeType;
  label: string;
  position: Position;
  config: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
}

/** The single document produced by the editor and interpreted by the worker. */
export interface FlowDocument {
  format: 'flowforge';
  schemaVersion: 1;
  id: string;
  name: string;
  summary: string;
  category: string;
  locale: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'exists'] as const;
export type Operator = (typeof OPERATORS)[number];

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export type ErrorClass =
  | 'configuration'
  | 'invalid_input'
  | 'temporary'
  | 'rate_limited'
  | 'permanent'
  | 'cancelled'
  | 'uncertain_effect';
