import { stableStringify } from './json';
import type { FlowDocument, FlowNode, NodeType } from './types';

export interface ComparableStep {
  nodeId: string;
  status: string;
  port: string | null;
  detail?: unknown;
}

export interface ComparableRun {
  document: FlowDocument;
  steps: ComparableStep[];
}

export type BlockChange = 'same' | 'changed' | 'added' | 'removed' | 'unpaired';

export interface ComparedBlock {
  nodeId: string;
  label: string;
  type: NodeType;
  change: BlockChange;
}

export interface DivergenceSide {
  status: string;
  port: string | null;
  config: Record<string, unknown> | null;
  detail: unknown;
}

export interface Divergence {
  index: number;
  nodeId: string;
  label: string;
  reason: 'decision' | 'status' | 'path';
  left: DivergenceSide | null;
  right: DivergenceSide | null;
}

export interface Comparison {
  blocks: ComparedBlock[];
  divergence: Divergence | null;
}

function compareBlocks(left: FlowDocument, right: FlowDocument): ComparedBlock[] {
  const before = new Map(left.nodes.map((node) => [node.id, node]));
  const after = new Map(right.nodes.map((node) => [node.id, node]));
  const block = (node: FlowNode, change: BlockChange): ComparedBlock => ({ nodeId: node.id, label: node.label, type: node.type, change });
  const blocks = left.nodes.map((node) => {
    const other = after.get(node.id);
    if (!other) return block(node, 'removed');
    if (other.type !== node.type) return block(other, 'unpaired');
    return block(other, stableStringify(node.config) === stableStringify(other.config) ? 'same' : 'changed');
  });
  for (const node of right.nodes) if (!before.has(node.id)) blocks.push(block(node, 'added'));
  return blocks;
}

/** Walks both executions block by block and stops at the first difference. */
export function compareRuns(left: ComparableRun, right: ComparableRun): Comparison {
  const side = (run: ComparableRun, step: ComparableStep | undefined): DivergenceSide | null =>
    step
      ? {
          status: step.status,
          port: step.port,
          config: run.document.nodes.find((node) => node.id === step.nodeId)?.config ?? null,
          detail: step.detail ?? null,
        }
      : null;

  let divergence: Divergence | null = null;
  const length = Math.max(left.steps.length, right.steps.length);
  for (let index = 0; index < length && !divergence; index += 1) {
    const a = left.steps[index];
    const b = right.steps[index];
    let reason: Divergence['reason'] | null = null;
    if (!a || !b || a.nodeId !== b.nodeId) reason = 'path';
    else if (a.port !== b.port) reason = 'decision';
    else if (a.status !== b.status) reason = 'status';
    if (!reason) continue;
    const nodeId = (a ?? b)!.nodeId;
    const node = left.document.nodes.find((item) => item.id === nodeId) ?? right.document.nodes.find((item) => item.id === nodeId);
    divergence = { index, nodeId, label: node?.label ?? nodeId, reason, left: side(left, a), right: side(right, b) };
  }
  return { blocks: compareBlocks(left.document, right.document), divergence };
}
