import { describe, expect, it } from 'vitest';
import { compareRuns, type ComparableRun } from '../src';
import { thresholdFlow } from './fixtures';

const run = (limit: number, port: 'true' | 'false'): ComparableRun => ({
  document: thresholdFlow(limit),
  steps: [
    { nodeId: 'start', status: 'succeeded', port: 'out' },
    { nodeId: 'check', status: 'succeeded', port, detail: { expected: limit, actual: 50000 } },
    { nodeId: port === 'true' ? 'review' : 'normal', status: 'succeeded', port: null },
  ],
});

describe('compareRuns', () => {
  it('finds the first block that decided differently and each limit', () => {
    const result = compareRuns(run(50000, 'true'), run(75000, 'false'));
    expect(result.divergence).toMatchObject({ nodeId: 'check', reason: 'decision' });
    expect(result.divergence?.left).toMatchObject({ port: 'true', config: { value: 50000 } });
    expect(result.divergence?.right).toMatchObject({ port: 'false', config: { value: 75000 } });
    expect(result.blocks.find((block) => block.nodeId === 'check')?.change).toBe('changed');
  });

  it('reports no divergence for identical paths', () => {
    expect(compareRuns(run(50000, 'true'), run(50000, 'true')).divergence).toBeNull();
  });

  it('says what each block did on each side', () => {
    const blocks = compareRuns(run(50000, 'true'), run(50000, 'false')).blocks;
    const byId = Object.fromEntries(blocks.map((block) => [block.nodeId, block]));
    expect(byId.check).toMatchObject({ change: 'same', left: { port: 'true' }, right: { port: 'false' } });
    expect(byId.review).toMatchObject({ left: { status: 'succeeded' }, right: null });
    expect(byId.normal).toMatchObject({ left: null, right: { status: 'succeeded' } });
  });

  it('marks blocks that only exist on one side', () => {
    const left = run(50000, 'true');
    const right = run(50000, 'true');
    right.document.nodes = right.document.nodes.filter((item) => item.id !== 'normal');
    right.document.edges = right.document.edges.filter((item) => item.target !== 'normal');
    expect(compareRuns(left, right).blocks).toContainEqual(expect.objectContaining({ nodeId: 'normal', change: 'removed' }));
  });
});
