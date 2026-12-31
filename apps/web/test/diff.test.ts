import { connect, createNode, type FlowDocument } from '@flowforge/engine';
import { describe, expect, it } from 'vitest';
import { diffDocuments } from '../src/editor/diff';

const block = (id: string, label: string, seconds: number, x = 0) => ({
  ...createNode('flow.wait', { x, y: 0 }, () => id),
  label,
  config: { seconds },
});
const flow = (...nodes: FlowDocument['nodes']): FlowDocument => ({
  format: 'flowforge',
  schemaVersion: 1,
  id: 'f',
  name: 'Teste',
  summary: '',
  category: 'Geral',
  locale: 'pt-BR',
  nodes,
  edges: [],
});

describe('differences between two drafts', () => {
  it('names the blocks that exist on one side only and the ones configured differently', () => {
    const server = flow(block('a', 'Aguardar A', 1), block('b', 'Aguardar B', 1));
    const local = flow(block('a', 'Aguardar A', 9), block('c', 'Aguardar C', 1));

    expect(diffDocuments(server, local)).toEqual({
      added: ['Aguardar C'],
      removed: ['Aguardar B'],
      changed: ['Aguardar A'],
      links: 0,
      renamed: false,
    });
  });

  it('counts links present on one side only', () => {
    const nodes = [block('a', 'A', 1), block('b', 'B', 1, 300)];
    const server = flow(...nodes);
    const local = connect(server, 'a', 'out', 'b');

    expect(diffDocuments(server, local).links).toBe(1);
  });

  it('ignores blocks that only moved', () => {
    const difference = diffDocuments(flow(block('a', 'A', 1)), flow(block('a', 'A', 1, 500)));

    expect(difference).toEqual({ added: [], removed: [], changed: [], links: 0, renamed: false });
  });
});
