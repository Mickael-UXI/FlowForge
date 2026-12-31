import { createNode, type FlowDocument } from '@flowforge/engine';
import { describe, expect, it } from 'vitest';
import { commit, createHistory, HISTORY_LIMIT, redo, undo } from '../src/editor/history';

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
const withNode = (document: FlowDocument, id: string, x = 0): FlowDocument => ({
  ...document,
  nodes: [...document.nodes, createNode('flow.wait', { x, y: 0 }, () => id)],
});

describe('editor history', () => {
  it('undoes and redoes one change at a time without duplicating blocks', () => {
    const one = withNode(empty, 'a');
    let history = commit(commit(createHistory(empty), one), withNode(one, 'b'));

    history = undo(history);
    expect(history.present.nodes.map((node) => node.id)).toEqual(['a']);
    history = redo(history);
    expect(history.present.nodes.map((node) => node.id)).toEqual(['a', 'b']);
  });

  it('keeps consecutive edits of the same field as a single undo step', () => {
    let history = commit(createHistory(empty), { ...empty, name: 'P' }, 'name');
    history = commit(history, { ...empty, name: 'Pe' }, 'name');
    history = commit(history, { ...empty, name: 'Ped' }, 'name');

    expect(undo(history).present.name).toBe('Teste');
  });

  it('starts a new step when the edited field changes', () => {
    let history = commit(createHistory(empty), { ...empty, name: 'P' }, 'name');
    history = commit(history, { ...empty, name: 'P', summary: 'x' }, 'summary');

    expect(undo(history).present).toMatchObject({ name: 'P', summary: '' });
  });

  it('forgets the redo branch after a new change', () => {
    let history = undo(commit(createHistory(empty), withNode(empty, 'a')));
    history = commit(history, withNode(empty, 'c'));

    expect(history.future).toEqual([]);
    expect(redo(history)).toBe(history);
  });

  it('does not record a change that changes nothing', () => {
    const history = createHistory(empty);
    expect(commit(history, empty)).toBe(history);
  });

  it('keeps a bounded number of steps', () => {
    let history = createHistory(empty);
    for (let index = 0; index < HISTORY_LIMIT + 20; index += 1) history = commit(history, { ...empty, name: `n${index}` });

    expect(history.past).toHaveLength(HISTORY_LIMIT);
  });
});
