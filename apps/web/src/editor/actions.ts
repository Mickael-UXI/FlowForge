import {
  connect,
  createNode,
  duplicateNodes,
  insertOnEdge,
  isTrigger,
  outputPorts,
  type FlowDocument,
  type NodeType,
  type Position,
} from '@flowforge/engine';
import type { Selection } from './selection';

const COLUMN = 320;
const ROW = 170;

export type InsertResult = { ok: true; document: FlowDocument; id: string } | { ok: false; reason: string };

/**
 * Puts a new block where the person is working: inside the selected link, after
 * the selected block, or at `center`.
 */
export function insertBlock(
  document: FlowDocument,
  type: NodeType,
  { selection, center, exact }: { selection: Selection; center: Position; exact?: boolean },
): InsertResult {
  if (isTrigger(type) && document.nodes.some((node) => isTrigger(node.type))) {
    return { ok: false, reason: 'O fluxo já tem um gatilho. Exclua o atual para trocar.' };
  }
  const edge = exact || selection.edges.length !== 1 ? undefined : document.edges.find((item) => item.id === selection.edges[0]);
  if (edge && !isTrigger(type)) {
    const from = document.nodes.find((node) => node.id === edge.source)!;
    const to = document.nodes.find((node) => node.id === edge.target)!;
    const block = createNode(type, {
      x: Math.round((from.position.x + to.position.x) / 2),
      y: Math.round((from.position.y + to.position.y) / 2) + ROW / 2,
    });
    return { ok: true, document: insertOnEdge(document, edge.id, block), id: block.id };
  }

  const source = exact || selection.nodes.length !== 1 ? undefined : document.nodes.find((node) => node.id === selection.nodes[0]);
  const ports = source && !isTrigger(type) ? outputPorts(source) : [];
  const index = ports.findIndex((port) => !document.edges.some((item) => item.source === source!.id && item.sourcePort === port.id));
  const block = createNode(type, index >= 0 ? { x: source!.position.x + COLUMN, y: source!.position.y + index * ROW } : center);
  const withBlock = { ...document, nodes: [...document.nodes, block] };
  return { ok: true, id: block.id, document: index >= 0 ? connect(withBlock, source!.id, ports[index]!.id, block.id) : withBlock };
}

export type Clip = Pick<FlowDocument, 'nodes' | 'edges'>;

/** The chosen blocks and the links between them. Triggers are never copied. */
export function copyBlocks(document: FlowDocument, ids: readonly string[]): Clip {
  const chosen = new Set(ids);
  const nodes = document.nodes.filter((node) => chosen.has(node.id) && !isTrigger(node.type));
  const kept = new Set(nodes.map((node) => node.id));
  return structuredClone({ nodes, edges: document.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target)) });
}

export function pasteBlocks(document: FlowDocument, clip: Clip): { document: FlowDocument; createdIds: string[] } {
  const copy = duplicateNodes(
    { ...document, nodes: clip.nodes, edges: clip.edges },
    clip.nodes.map((node) => node.id),
  );
  const created = new Set(copy.createdIds);
  return {
    createdIds: copy.createdIds,
    document: {
      ...document,
      nodes: [...document.nodes, ...copy.document.nodes.filter((node) => created.has(node.id))],
      edges: [...document.edges, ...copy.document.edges.filter((edge) => created.has(edge.source))],
    },
  };
}
