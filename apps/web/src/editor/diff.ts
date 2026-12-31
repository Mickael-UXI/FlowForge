import type { FlowDocument, FlowEdge } from '@flowforge/engine';

export interface DocumentDiff {
  added: string[];
  removed: string[];
  changed: string[];
  /** Links present on one side only. */
  links: number;
  renamed: boolean;
}

const linkKey = (edge: FlowEdge) => `${edge.source}|${edge.sourcePort}|${edge.target}`;

/** What differs from the saved draft to the local one, ignoring positions. */
export function diffDocuments(saved: FlowDocument, local: FlowDocument): DocumentDiff {
  const before = new Map(saved.nodes.map((node) => [node.id, node]));
  const after = new Set(local.nodes.map((node) => node.id));
  const savedLinks = new Set(saved.edges.map(linkKey));
  const localLinks = new Set(local.edges.map(linkKey));
  return {
    added: local.nodes.filter((node) => !before.has(node.id)).map((node) => node.label),
    removed: saved.nodes.filter((node) => !after.has(node.id)).map((node) => node.label),
    changed: local.nodes
      .filter((node) => {
        const previous = before.get(node.id);
        return previous && (previous.label !== node.label || JSON.stringify(previous.config) !== JSON.stringify(node.config));
      })
      .map((node) => node.label),
    links: [...savedLinks].filter((key) => !localLinks.has(key)).length + [...localLinks].filter((key) => !savedLinks.has(key)).length,
    renamed: saved.name !== local.name,
  };
}
