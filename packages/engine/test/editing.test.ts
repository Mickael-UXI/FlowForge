import { describe, expect, it } from 'vitest';
import { autoLayout, checkConnection, duplicateNodes, insertOnEdge, removeNodes, validateFlow } from '../src';
import { thresholdFlow } from './fixtures';

const ids = () => {
  let counter = 0;
  return () => `new${++counter}`;
};

describe('checkConnection', () => {
  it('explains why a connection is refused', () => {
    const flow = thresholdFlow();
    expect(checkConnection(flow, 'review', 'out', 'check')).toMatchObject({ ok: false, reason: expect.stringMatching(/ciclo/i) });
    expect(checkConnection(flow, 'review', 'out', 'start')).toMatchObject({ ok: false, reason: expect.stringMatching(/gatilho/i) });
    expect(checkConnection(flow, 'check', 'true', 'normal')).toMatchObject({ ok: false, reason: expect.stringMatching(/já tem/i) });
    expect(checkConnection(flow, 'review', 'out', 'review').ok).toBe(false);
    expect(checkConnection(flow, 'review', 'out', 'normal').ok).toBe(true);
  });
});

describe('duplicateNodes', () => {
  it('copies internal links with new ids and drops external ones', () => {
    const { document, createdIds } = duplicateNodes(thresholdFlow(), ['check', 'review'], ids());
    expect(createdIds).toEqual(['new1', 'new2']);
    const copied = document.edges.filter((item) => createdIds.includes(item.source) || createdIds.includes(item.target));
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({ source: 'new1', sourcePort: 'true', target: 'new2' });
  });

  it('copies a condition and both of its targets as an independent set (R03)', () => {
    const original = thresholdFlow();
    const { document, createdIds } = duplicateNodes(original, ['check', 'review', 'normal'], ids());
    const copied = document.edges.filter((item) => createdIds.includes(item.source));
    expect(copied.map((item) => [item.source, item.sourcePort, item.target])).toEqual([
      ['new1', 'true', 'new2'],
      ['new1', 'false', 'new3'],
    ]);
    expect(new Set([...document.nodes, ...document.edges].map((item) => item.id)).size).toBe(document.nodes.length + document.edges.length);
    const [check, copy] = ['check', 'new1'].map((id) => document.nodes.find((item) => item.id === id)!);
    (copy!.config as { value: number }).value = 1;
    expect(check!.config).toEqual(original.nodes.find((item) => item.id === 'check')!.config);
  });
});

describe('removeNodes and insertOnEdge', () => {
  it('removes links with their blocks', () => {
    const next = removeNodes(thresholdFlow(), ['check']);
    expect(next.edges).toEqual([]);
  });

  it('splits an edge keeping the flow valid', () => {
    const flow = thresholdFlow();
    const edgeId = flow.edges[0]!.id;
    const inserted = insertOnEdge(flow, edgeId, { id: 'pause', type: 'flow.wait', label: 'Aguardar', position: { x: 0, y: 0 }, config: { seconds: 5 } }, ids());
    expect(validateFlow(inserted).errors).toEqual([]);
    expect(inserted.edges.map((item) => `${item.source}>${item.target}`)).toEqual(
      expect.arrayContaining(['start>pause', 'pause>check']),
    );
  });
});

describe('autoLayout', () => {
  it('places every successor to the right of its source', () => {
    const laid = autoLayout(thresholdFlow());
    const x = new Map(laid.nodes.map((item) => [item.id, item.position.x]));
    for (const item of laid.edges) expect(x.get(item.target)!).toBeGreaterThan(x.get(item.source)!);
    const review = laid.nodes.find((item) => item.id === 'review')!;
    const normal = laid.nodes.find((item) => item.id === 'normal')!;
    expect(review.position.y).toBeLessThan(normal.position.y);
  });
});
