import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyHttpSuccess, documentSchema, validateFlow } from '../src';

const folder = fileURLToPath(new URL('../../../exemplos/modelos/', import.meta.url));
const files = readdirSync(folder).filter((file) => file.endsWith('.json'));

describe('template kit', () => {
  it('ships eight models', () => {
    expect(files).toHaveLength(8);
  });

  it.each(files)('%s can be published without errors or warnings', (file) => {
    const document = documentSchema.parse(JSON.parse(readFileSync(folder + file, 'utf8')));
    expect(validateFlow(document)).toEqual({ errors: [], warnings: [] });
  });
});

describe('http response data', () => {
  it('keeps previous fields and adds the response and its measurement', () => {
    const data = applyHttpSuccess({ pedidoId: 'P-1' }, 'revisao', { id: 'rev-1' }, { status: 201, duracaoMs: 42 });
    expect(data).toEqual({ pedidoId: 'P-1', revisao: { id: 'rev-1' }, revisaoMeta: { status: 201, duracaoMs: 42 } });
  });
});
