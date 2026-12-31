import { connect, createNode, validateFlow, type FlowDocument } from '@flowforge/engine';
import { describe, expect, it } from 'vitest';
import { copyBlocks, insertBlock, pasteBlocks } from '../src/editor/actions';

const empty: FlowDocument = {
  format: 'flowforge',
  schemaVersion: 1,
  id: 'f',
  name: 'Teste',
  summary: '',
  category: 'Geral',
  locale: 'pt-BR',
  nodes: [],
  edges: [],
};
const node = (type: Parameters<typeof createNode>[0], id: string, x = 0) => createNode(type, { x, y: 0 }, () => id);
const center = { x: 100, y: 100 };

describe('inserting a block', () => {
  it('connects it after the selected block, on its first free output', () => {
    const document = { ...empty, nodes: [node('trigger.manual', 't')] };

    const result = insertBlock(document, 'flow.wait', { selection: { nodes: ['t'], edges: [] }, center });

    expect(result.ok && result.document.edges).toMatchObject([{ source: 't', sourcePort: 'out', target: result.ok && result.id }]);
    expect(result.ok && result.document.nodes[1]!.position.x).toBeGreaterThan(0);
  });

  it('places it in the middle of the selected link', () => {
    const base = { ...empty, nodes: [node('trigger.manual', 't'), node('flow.wait', 'w', 600)] };
    const document = connect(base, 't', 'out', 'w', () => 'e1');

    const result = insertBlock(document, 'flow.wait', { selection: { nodes: [], edges: ['e1'] }, center });

    expect(result.ok && result.document.edges.map((edge) => [edge.source, edge.target])).toEqual([
      ['t', result.ok && result.id],
      [result.ok && result.id, 'w'],
    ]);
  });

  it('leaves it loose in the middle of the view when nothing is selected', () => {
    const result = insertBlock(empty, 'flow.wait', { selection: { nodes: [], edges: [] }, center });

    expect(result.ok && result.document.nodes[0]!.position).toEqual(center);
    expect(result.ok && result.document.edges).toEqual([]);
  });

  it('refuses a second trigger and says why', () => {
    const document = { ...empty, nodes: [node('trigger.manual', 't')] };

    const result = insertBlock(document, 'trigger.webhook', { selection: { nodes: [], edges: [] }, center });

    expect(result).toEqual({ ok: false, reason: expect.stringContaining('gatilho') });
  });
});

describe('copy and paste', () => {
  it('pastes blocks with new ids, keeping the links between them and never the trigger', () => {
    let document: FlowDocument = { ...empty, nodes: [node('trigger.manual', 't'), node('flow.wait', 'a', 300), node('flow.wait', 'b', 600)] };
    document = connect(connect(document, 't', 'out', 'a', () => 'e1'), 'a', 'out', 'b', () => 'e2');

    const clip = copyBlocks(document, ['t', 'a', 'b']);
    const pasted = pasteBlocks(document, clip);

    expect(pasted.createdIds).toHaveLength(2);
    expect(new Set(pasted.document.nodes.map((item) => item.id)).size).toBe(5);
    expect(pasted.document.edges).toHaveLength(3);
    expect(pasted.document.edges[2]).toMatchObject({ source: pasted.createdIds[0], target: pasted.createdIds[1] });
    expect(validateFlow(pasted.document).errors.some((issue) => issue.code === 'duplicate_id')).toBe(false);
  });

  it('does not let a later change of the original alter the copy', () => {
    const document = { ...empty, nodes: [node('flow.wait', 'a')] };
    const clip = copyBlocks(document, ['a']);
    document.nodes[0]!.config.seconds = 999;

    expect(pasteBlocks(empty, clip).document.nodes[0]!.config.seconds).toBe(60);
  });
});
