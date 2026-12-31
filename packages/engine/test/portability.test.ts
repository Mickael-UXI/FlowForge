import { describe, expect, it } from 'vitest';
import { cloneDocument, exportDocument, parseImport } from '../src';
import { doc, edge, node, thresholdFlow } from './fixtures';

describe('cloneDocument', () => {
  it('creates independent ids and remaps every edge', () => {
    let counter = 0;
    const copy = cloneDocument(thresholdFlow(), () => `n${++counter}`);
    const ids = new Set(copy.nodes.map((item) => item.id));
    expect(ids.size).toBe(4);
    expect(copy.nodes.some((item) => item.id === 'check')).toBe(false);
    for (const item of copy.edges) {
      expect(ids.has(item.source) && ids.has(item.target)).toBe(true);
    }
    copy.nodes[1]!.config.value = 1;
    expect(thresholdFlow().nodes[1]!.config.value).toBe(50000);
  });
});

describe('exportDocument', () => {
  it('keeps public parameters and drops secrets, samples and unknown keys', () => {
    const flow = doc(
      [
        node('start', 'trigger.webhook', { event: 'pedido.criado', sample: { cpf: '1' }, secret: 's3cr3t', publicId: 'abc' }),
        node('call', 'action.http', {
          connectionKey: 'demo',
          connectionId: 'c-1',
          token: 'tkn',
          method: 'GET',
          path: '/status',
          as: 'status',
        }),
      ],
      [edge('start', 'out', 'call')],
    );
    const json = JSON.stringify(exportDocument(flow));
    for (const forbidden of ['s3cr3t', 'tkn', 'c-1', 'publicId', 'sample', 'cpf']) {
      expect(json).not.toContain(forbidden);
    }
    expect(json).toContain('connectionKey');
  });
});

describe('parseImport', () => {
  it('rejects other formats and future schema versions', () => {
    expect(parseImport({ format: 'other' }).ok).toBe(false);
    expect(parseImport({ ...thresholdFlow(), schemaVersion: 2 }).ok).toBe(false);
  });

  it('round trips an export with the same behaviour and new ids', () => {
    let counter = 0;
    const result = parseImport(exportDocument(thresholdFlow()), () => `i${++counter}`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes.map((item) => [item.type, item.config])).toEqual(
      thresholdFlow().nodes.map((item) => [item.type, item.config]),
    );
  });
});
