import { BLOCKS } from './catalog';
import { newId, type IdFactory } from './editing';
import { documentSchema } from './schema';
import type { FlowDocument } from './types';

/** An independent copy: new identifiers and no shared references. */
export function cloneDocument(document: FlowDocument, ids: IdFactory = newId): FlowDocument {
  const copy = structuredClone(document);
  const mapping = new Map(copy.nodes.map((node) => [node.id, ids()]));
  return {
    ...copy,
    id: ids(),
    nodes: copy.nodes.map((node) => ({ ...node, id: mapping.get(node.id)! })),
    edges: copy.edges
      .filter((edge) => mapping.has(edge.source) && mapping.has(edge.target))
      .map((edge) => ({
        ...edge,
        id: `${mapping.get(edge.source)}-${edge.sourcePort}-${mapping.get(edge.target)}`,
        source: mapping.get(edge.source)!,
        target: mapping.get(edge.target)!,
      })),
  };
}

function publicConfig(node: FlowDocument['nodes'][number]): Record<string, unknown> {
  const allowed = BLOCKS[node.type].exportable;
  return Object.fromEntries(Object.entries(structuredClone(node.config)).filter(([key]) => allowed.includes(key)));
}

/** Structure and public parameters only: no credentials, samples or run data. */
export function exportDocument(document: FlowDocument): FlowDocument {
  return {
    format: 'flowforge',
    schemaVersion: 1,
    id: document.id,
    name: document.name,
    summary: document.summary,
    category: document.category,
    locale: document.locale,
    nodes: document.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      label: node.label,
      position: { ...node.position },
      config: publicConfig(node),
    })),
    edges: document.edges.map(({ id, source, sourcePort, target, targetPort }) => ({ id, source, sourcePort, target, targetPort })),
  };
}

export function parseImport(input: unknown, ids: IdFactory = newId): { ok: true; document: FlowDocument } | { ok: false; error: string } {
  const header = input as { format?: unknown; schemaVersion?: unknown } | null;
  if (!header || typeof header !== 'object' || header.format !== 'flowforge') {
    return { ok: false, error: 'O arquivo não é um fluxo FlowForge (campo "format").' };
  }
  if (header.schemaVersion !== 1) {
    return { ok: false, error: `Versão de formato não suportada: ${String(header.schemaVersion)}. Este FlowForge lê a versão 1.` };
  }
  const parsed = documentSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { ok: false, error: `Arquivo inválido em "${issue.path.join('.')}": ${issue.message}` };
  }
  return { ok: true, document: cloneDocument(exportDocument(parsed.data), ids) };
}
