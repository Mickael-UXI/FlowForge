import { BLOCKS, isTrigger, outputPorts } from './catalog';
import { outgoing, reachableFrom } from './graph';
import type { FlowDocument, FlowEdge, FlowNode, NodeType, Position } from './types';

export type IdFactory = () => string;

export function newId(prefix = 'n'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function createNode(type: NodeType, position: Position, ids: IdFactory = newId): FlowNode {
  const block = BLOCKS[type];
  return { id: ids(), type, label: block.label, position, config: block.defaults() };
}

export function checkConnection(
  document: FlowDocument,
  source: string,
  sourcePort: string,
  target: string,
): { ok: true } | { ok: false; reason: string } {
  const from = document.nodes.find((node) => node.id === source);
  const to = document.nodes.find((node) => node.id === target);
  if (!from || !to) return { ok: false, reason: 'Bloco não encontrado.' };
  if (source === target) return { ok: false, reason: 'Um bloco não pode se ligar a ele mesmo.' };
  const port = outputPorts(from).find((item) => item.id === sourcePort);
  if (!port) return { ok: false, reason: `"${from.label}" não tem essa saída.` };
  if (isTrigger(to.type)) return { ok: false, reason: 'O gatilho é o começo do fluxo e não recebe ligações.' };
  if (document.edges.some((edge) => edge.source === source && edge.sourcePort === sourcePort)) {
    return { ok: false, reason: `A saída "${port.label}" já tem uma ligação. Remova-a antes de criar outra.` };
  }
  if (reachableFrom(target, outgoing(document.edges)).has(source)) {
    return { ok: false, reason: 'Essa ligação criaria um ciclo: o fluxo voltaria para um bloco anterior.' };
  }
  return { ok: true };
}

export function connect(
  document: FlowDocument,
  source: string,
  sourcePort: string,
  target: string,
  ids: IdFactory = () => newId('e'),
): FlowDocument {
  if (!checkConnection(document, source, sourcePort, target).ok) return document;
  const edge: FlowEdge = { id: ids(), source, sourcePort, target, targetPort: 'in' };
  return { ...document, edges: [...document.edges, edge] };
}

export function removeNodes(document: FlowDocument, nodeIds: readonly string[]): FlowDocument {
  const gone = new Set(nodeIds);
  return {
    ...document,
    nodes: document.nodes.filter((node) => !gone.has(node.id)),
    edges: document.edges.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target)),
  };
}

export function removeEdges(document: FlowDocument, edgeIds: readonly string[]): FlowDocument {
  const gone = new Set(edgeIds);
  return { ...document, edges: document.edges.filter((edge) => !gone.has(edge.id)) };
}

/** Edges of the given blocks that stop being valid after a configuration change. */
export function brokenEdges(document: FlowDocument): FlowEdge[] {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  return document.edges.filter((edge) => {
    const source = nodes.get(edge.source);
    return !source || !nodes.has(edge.target) || !outputPorts(source).some((port) => port.id === edge.sourcePort);
  });
}

/** Copies blocks and the links between them. Links to other blocks are not copied. */
export function duplicateNodes(
  document: FlowDocument,
  nodeIds: readonly string[],
  ids: IdFactory = newId,
  offset: Position = { x: 40, y: 40 },
): { document: FlowDocument; createdIds: string[] } {
  const mapping = new Map<string, string>();
  const copies: FlowNode[] = [];
  for (const node of document.nodes) {
    // A flow has a single trigger, so it is never duplicated.
    if (!nodeIds.includes(node.id) || isTrigger(node.type)) continue;
    const id = ids();
    mapping.set(node.id, id);
    copies.push({ ...structuredClone(node), id, position: { x: node.position.x + offset.x, y: node.position.y + offset.y } });
  }
  const edges = document.edges
    .filter((edge) => mapping.has(edge.source) && mapping.has(edge.target))
    .map((edge) => ({
      ...edge,
      id: `${mapping.get(edge.source)}-${edge.sourcePort}-${mapping.get(edge.target)}`,
      source: mapping.get(edge.source)!,
      target: mapping.get(edge.target)!,
    }));
  return {
    document: { ...document, nodes: [...document.nodes, ...copies], edges: [...document.edges, ...edges] },
    createdIds: copies.map((node) => node.id),
  };
}

/** Places a block in the middle of an existing link. */
export function insertOnEdge(
  document: FlowDocument,
  edgeId: string,
  node: FlowNode,
  ids: IdFactory = () => newId('e'),
): FlowDocument {
  const edge = document.edges.find((item) => item.id === edgeId);
  if (!edge || isTrigger(node.type)) return document;
  const first = outputPorts(node).find((port) => port.id !== 'error')!;
  const edges = document.edges.filter((item) => item.id !== edgeId);
  edges.push({ id: ids(), source: edge.source, sourcePort: edge.sourcePort, target: node.id, targetPort: 'in' });
  edges.push({ id: ids(), source: node.id, sourcePort: first.id, target: edge.target, targetPort: 'in' });
  return { ...document, nodes: [...document.nodes, node], edges };
}

const COLUMN_WIDTH = 320;
const ROW_HEIGHT = 170;

/** Left to right layered layout; outputs keep their order from top to bottom. */
export function autoLayout(document: FlowDocument): FlowDocument {
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const edges = outgoing(document.edges.filter((edge) => byId.has(edge.source) && byId.has(edge.target)));
  const depth = new Map<string, number>(document.nodes.map((node) => [node.id, 0]));
  // Longest path, bounded by the node count so a cyclic draft still finishes.
  for (let pass = 0; pass < document.nodes.length; pass += 1) {
    let changed = false;
    for (const list of edges.values()) {
      for (const edge of list) {
        const next = depth.get(edge.source)! + 1;
        if (next > depth.get(edge.target)! && next < document.nodes.length) {
          depth.set(edge.target, next);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const visited: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    visited.push(id);
    for (const port of outputPorts(byId.get(id)!)) {
      const edge = edges.get(id)?.find((item) => item.sourcePort === port.id);
      if (edge) visit(edge.target);
    }
  };
  for (const node of document.nodes) if (isTrigger(node.type)) visit(node.id);
  for (const node of document.nodes) visit(node.id);

  const rows = new Map<number, number>();
  const positions = new Map<string, Position>();
  for (const id of visited) {
    const column = depth.get(id)!;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    positions.set(id, { x: column * COLUMN_WIDTH, y: row * ROW_HEIGHT });
  }
  return { ...document, nodes: document.nodes.map((node) => ({ ...node, position: positions.get(node.id)! })) };
}
