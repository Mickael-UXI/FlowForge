import { connect, createNode, type FlowDocument, type Issue } from '@flowforge/engine';
import { describe, expect, it } from 'vitest';
import { mergeIssues } from '../src/editor/issues';

const empty: FlowDocument = {
  format: 'flowforge',
  schemaVersion: 1,
  id: 'flow',
  name: 'Fluxo',
  summary: '',
  category: 'Outros',
  locale: 'pt-BR',
  nodes: [],
  edges: [],
};
const trigger = createNode('trigger.manual', { x: 0, y: 0 });
const record = createNode('action.record', { x: 300, y: 0 });
const alone: FlowDocument = { ...empty, nodes: [trigger] };
const complete = connect({ ...empty, nodes: [trigger, record] }, trigger.id, 'out', record.id);

const serverOnly: Issue = { code: 'connection_missing', severity: 'error', nodeId: record.id, field: 'config.connectionKey', message: 'Conexão não encontrada.' };
const flowLevel: Issue = { code: 'action_missing', severity: 'error', message: 'Adicione uma ação.' };

describe('problems shown in the editor', () => {
  it('drops what the server said about an earlier drawing', () => {
    const issues = mergeIssues(complete, { document: alone, issues: [flowLevel] });
    expect(issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it('adds what only the server knows about the current drawing', () => {
    const issues = mergeIssues(complete, { document: complete, issues: [serverOnly] });
    expect(issues).toContainEqual(serverOnly);
  });

  it('does not repeat a problem found on both sides', () => {
    const local = mergeIssues(alone, null);
    const issues = mergeIssues(alone, { document: alone, issues: local });
    expect(issues).toEqual(local);
    expect(local.some((issue) => issue.code === 'action_missing')).toBe(true);
  });
});
