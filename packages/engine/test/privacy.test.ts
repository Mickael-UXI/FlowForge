import { describe, expect, it } from 'vitest';
import { maskSensitive, previewJson, jsonDepth, checkInput } from '../src';

describe('maskSensitive', () => {
  it('masks configured keys at any depth without touching other values', () => {
    expect(maskSensitive({ a: { Token: 'x', ok: 0 }, list: [{ cpf: '1' }], email: 'a@b' }, ['email'])).toEqual({
      a: { Token: '[mascarado]', ok: 0 },
      list: [{ cpf: '[mascarado]' }],
      email: '[mascarado]',
    });
  });
});

describe('limits', () => {
  it('measures depth and refuses non object or oversized inputs', () => {
    expect(jsonDepth({ a: { b: [1] } })).toBe(3);
    expect(checkInput([1]).ok).toBe(false);
    expect(checkInput({ a: 'x'.repeat(300_000) }).ok).toBe(false);
    expect(checkInput({ a: 1 }).ok).toBe(true);
  });

  it('truncates long previews', () => {
    expect(previewJson({ a: 'x'.repeat(100) }, 20).length).toBeLessThanOrEqual(21);
  });
});
