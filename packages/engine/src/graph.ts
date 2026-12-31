import { BLOCKS, isAction, isTrigger, outputPorts } from './catalog';
import { fingerprint } from './json';
import { LIMITS } from './limits';
import { checkConfig } from './schema';
import type { FlowDocument, FlowEdge, FlowNode } from './types';

export interface Issue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  nodeId?: string;
  edgeId?: string;
  port?: string;
  field?: string;
}

export interface ValidationReport {
  errors: Issue[];
  warnings: Issue[];
}

const name = (node: FlowNode) => node.label || BLOCKS[node.type].label;

export function outgoing(edges: FlowEdge[]): Map<string, FlowEdge[]> {
  const map = new Map<string, FlowEdge[]>();
  for (const edge of edges) {
    const list = map.get(edge.source);
    if (list) list.push(edge);
    else map.set(edge.source, [edge]);
  }
  return map;
}

/** Nodes on a cycle, found with an iterative three colour walk. */
function findCycleNode(nodes: Map<string, FlowNode>, edges: Map<string, FlowEdge[]>): string | undefined {
  const state = new Map<string, 'visiting' | 'done'>();
  for (const start of nodes.keys()) {
    if (state.has(start)) continue;
    const stack: { id: string; next: number }[] = [{ id: start, next: 0 }];
    state.set(start, 'visiting');
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      const edge = edges.get(frame.id)?.[frame.next];
      if (!edge) {
        state.set(frame.id, 'done');
        stack.pop();
        continue;
      }
      frame.next += 1;
      if (edge.target === edge.source || !nodes.has(edge.target)) continue;
      const seen = state.get(edge.target);
      if (seen === 'visiting') return edge.target;
      if (!seen) {
        state.set(edge.target, 'visiting');
        stack.push({ id: edge.target, next: 0 });
      }
    }
  }
  return undefined;
}

export function reachableFrom(start: string, edges: Map<string, FlowEdge[]>): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    for (const edge of edges.get(queue.shift()!) ?? []) {
      if (!seen.has(edge.target)) {
        seen.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return seen;
}

export function validateFlow(document: FlowDocument): ValidationReport {
  const issues: Issue[] = [];
  const error = (issue: Omit<Issue, 'severity'>) => issues.push({ ...issue, severity: 'error' });

  if (document.nodes.length > LIMITS.maxNodes) error({ code: 'too_many_nodes', message: `O limite é de ${LIMITS.maxNodes} blocos.` });
  if (document.edges.length > LIMITS.maxEdges) error({ code: 'too_many_edges', message: `O limite é de ${LIMITS.maxEdges} ligações.` });

  const nodes = new Map<string, FlowNode>();
  for (const node of document.nodes) {
    if (nodes.has(node.id)) error({ code: 'duplicate_node_id', nodeId: node.id, message: 'Há dois blocos com o mesmo identificador.' });
    nodes.set(node.id, node);
  }

  const edgeIds = new Set<string>();
  const usedPorts = new Set<string>();
  const valid: FlowEdge[] = [];
  for (const edge of document.edges) {
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (edgeIds.has(edge.id)) error({ code: 'duplicate_edge_id', edgeId: edge.id, message: 'Há duas ligações com o mesmo identificador.' });
    edgeIds.add(edge.id);
    if (!source) {
      error({ code: 'edge_unknown_source', edgeId: edge.id, message: 'Uma ligação parte de um bloco que não existe.' });
      continue;
    }
    if (!target) {
      error({ code: 'edge_unknown_target', edgeId: edge.id, nodeId: source.id, message: `"${name(source)}" aponta para um bloco que não existe.` });
      continue;
    }
    if (source.id === target.id) {
      error({ code: 'self_loop', edgeId: edge.id, nodeId: source.id, message: `"${name(source)}" está ligado a si mesmo.` });
      continue;
    }
    if (!outputPorts(source).some((port) => port.id === edge.sourcePort)) {
      error({ code: 'edge_bad_port', edgeId: edge.id, nodeId: source.id, port: edge.sourcePort, message: `"${name(source)}" não tem a saída "${edge.sourcePort}".` });
      continue;
    }
    if (edge.targetPort !== 'in') {
      error({ code: 'edge_bad_target_port', edgeId: edge.id, nodeId: target.id, message: 'Ligações só entram pela porta de entrada.' });
      continue;
    }
    if (isTrigger(target.type)) {
      error({ code: 'trigger_has_input', edgeId: edge.id, nodeId: target.id, message: `O gatilho "${name(target)}" não recebe ligações.` });
      continue;
    }
    const key = `${edge.source}\u0000${edge.sourcePort}`;
    if (usedPorts.has(key)) {
      error({ code: 'port_multiple_edges', edgeId: edge.id, nodeId: source.id, port: edge.sourcePort, message: `Cada saída aceita uma ligação. "${name(source)}" tem duas na mesma.` });
      continue;
    }
    usedPorts.add(key);
    valid.push(edge);
  }

  const edges = outgoing(valid);
  const cycleNode = findCycleNode(nodes, edges);
  if (cycleNode) {
    error({ code: 'cycle', nodeId: cycleNode, message: `As ligações formam um ciclo em "${name(nodes.get(cycleNode)!)}". Remova uma delas.` });
  }

  const triggers = document.nodes.filter((node) => isTrigger(node.type));
  if (triggers.length === 0) error({ code: 'trigger_missing', message: 'Adicione um gatilho para o fluxo saber quando começar.' });
  for (const extra of triggers.slice(1)) {
    error({ code: 'trigger_multiple', nodeId: extra.id, message: 'Um fluxo tem um único gatilho. Remova os demais.' });
  }

  if (triggers.length === 1) {
    const reachable = reachableFrom(triggers[0]!.id, edges);
    for (const node of document.nodes) {
      if (!reachable.has(node.id)) {
        error({ code: 'unreachable', nodeId: node.id, message: `"${name(node)}" não é alcançado a partir do gatilho.` });
        continue;
      }
      for (const port of outputPorts(node)) {
        if (port.required && !usedPorts.has(`${node.id}\u0000${port.id}`)) {
          error({ code: 'dead_end', nodeId: node.id, port: port.id, message: `Ligue a saída "${port.label}" de "${name(node)}" até uma ação.` });
        }
      }
    }
    if (![...reachable].some((nodeId) => isAction(nodes.get(nodeId)!.type))) {
      error({ code: 'action_missing', message: 'Adicione ao menos uma ação (Chamar uma API ou Guardar registro).' });
    }
  }

  for (const node of document.nodes) {
    for (const problem of checkConfig(node.type, node.config)) {
      error({ code: 'config_invalid', nodeId: node.id, field: problem.field, message: `${name(node)}: ${problem.message}.`.replace(/\.\.$/, '.') });
    }
    if (node.type === 'action.http' && !usedPorts.has(`${node.id}\u0000error`)) {
      issues.push({ code: 'http_without_error_branch', severity: 'warning', nodeId: node.id, message: `"${name(node)}" não tem caminho de erro: se a API falhar, a execução termina em falha.` });
    }
  }

  return {
    errors: issues.filter((issue) => issue.severity === 'error'),
    warnings: issues.filter((issue) => issue.severity === 'warning'),
  };
}

export interface CompiledFlow {
  trigger: FlowNode;
  nodes: Map<string, FlowNode>;
  next: (nodeId: string, port: string) => string | undefined;
  /** Evaluation order from the trigger, independent of canvas positions. */
  order: string[];
  checksum: string;
}

export function behaviourChecksum(document: FlowDocument): string {
  return fingerprint({
    nodes: [...document.nodes].sort((a, b) => a.id.localeCompare(b.id)).map(({ id, type, config }) => ({ id, type, config })),
    edges: document.edges.map(({ source, sourcePort, target }) => `${source}:${sourcePort}>${target}`).sort(),
  });
}

export function compileFlow(document: FlowDocument): CompiledFlow {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  const trigger = document.nodes.find((node) => isTrigger(node.type));
  if (!trigger) throw new Error('O fluxo não tem gatilho.');
  const table = new Map(document.edges.map((edge) => [`${edge.source}\u0000${edge.sourcePort}`, edge.target]));
  const next = (nodeId: string, port: string) => table.get(`${nodeId}\u0000${port}`);

  const order: string[] = [];
  const queue = [trigger.id];
  const seen = new Set(queue);
  while (queue.length) {
    const current = queue.shift()!;
    order.push(current);
    for (const port of outputPorts(nodes.get(current)!)) {
      const target = next(current, port.id);
      if (target && nodes.has(target) && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return { trigger, nodes, next, order, checksum: behaviourChecksum(document) };
}
