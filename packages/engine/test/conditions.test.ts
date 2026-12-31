import { describe, expect, it } from 'vitest';
import { evaluateCondition, getPath, selectCase, applyMap } from '../src';

const data = {
  totalCentavos: 50000,
  zero: 0,
  flag: false,
  empty: '',
  nothing: null,
  text: 'pedido urgente',
  tags: ['loja', 'vip'],
  estoque: { disponiveis: 3 },
};

describe('getPath', () => {
  it('reads nested own properties and keeps falsy values', () => {
    expect(getPath(data, 'estoque.disponiveis')).toEqual({ found: true, value: 3 });
    expect(getPath(data, 'zero')).toEqual({ found: true, value: 0 });
    expect(getPath(data, 'flag')).toEqual({ found: true, value: false });
    expect(getPath(data, 'empty')).toEqual({ found: true, value: '' });
    expect(getPath(data, 'tags.1')).toEqual({ found: true, value: 'vip' });
  });

  it('tells a missing field apart from a null value', () => {
    expect(getPath(data, 'nothing')).toEqual({ found: true, value: null });
    expect(getPath(data, 'absent')).toEqual({ found: false, value: undefined });
  });

  it('never walks into the prototype chain', () => {
    expect(getPath(data, '__proto__').found).toBe(false);
    expect(getPath(data, 'constructor.name').found).toBe(false);
    expect(getPath(data, 'text.length').found).toBe(false);
  });
});

describe('evaluateCondition', () => {
  const run = (path: string, op: string, value?: unknown) => evaluateCondition(data, { path, op, value } as never);

  it('includes the limit for gte and excludes it for gt', () => {
    expect(run('totalCentavos', 'gte', 50000)).toMatchObject({ ok: true, result: true });
    expect(run('totalCentavos', 'gt', 50000)).toMatchObject({ ok: true, result: false });
    expect(run('totalCentavos', 'lt', 50001)).toMatchObject({ ok: true, result: true });
    expect(run('totalCentavos', 'lte', 49999)).toMatchObject({ ok: true, result: false });
  });

  it('never coerces strings into numbers', () => {
    expect(run('totalCentavos', 'eq', '50000')).toMatchObject({ ok: true, result: false });
    expect(run('totalCentavos', 'gte', '50000')).toMatchObject({ ok: false, error: { code: 'type_mismatch' } });
  });

  it('fails explicitly when a compared field is absent, but exists answers false', () => {
    expect(run('absent', 'eq', 1)).toMatchObject({ ok: false, error: { code: 'field_missing' } });
    expect(run('absent', 'exists')).toMatchObject({ ok: true, result: false });
    expect(run('nothing', 'exists')).toMatchObject({ ok: true, result: true });
  });

  it('handles contains for text and lists', () => {
    expect(run('text', 'contains', 'urgente')).toMatchObject({ result: true });
    expect(run('tags', 'contains', 'vip')).toMatchObject({ result: true });
    expect(run('totalCentavos', 'contains', '5')).toMatchObject({ ok: false });
  });

  it('reports the evaluated value and its type', () => {
    expect(run('flag', 'eq', false)).toMatchObject({ result: true, actual: false, actualType: 'boolean' });
  });
});

describe('selectCase', () => {
  const config = { path: 'origem', cases: [{ value: 'site', port: 'site' }, { value: 'evento', port: 'evento' }] };

  it('picks the first strictly equal case', () => {
    expect(selectCase({ origem: 'evento' }, config).port).toBe('evento');
  });

  it('falls back to default for unknown or missing values', () => {
    expect(selectCase({ origem: 'indicacao' }, config).port).toBe('default');
    expect(selectCase({}, config)).toMatchObject({ port: 'default', found: false });
  });

  it('matches 0, false and empty text as values, not as absence (R05)', () => {
    const falsy = {
      path: 'v',
      cases: [
        { value: 0, port: 'zero' },
        { value: false, port: 'no' },
        { value: '', port: 'blank' },
      ],
    };
    expect(selectCase({ v: 0 }, falsy)).toMatchObject({ port: 'zero', found: true });
    expect(selectCase({ v: false }, falsy)).toMatchObject({ port: 'no', found: true });
    expect(selectCase({ v: '' }, falsy)).toMatchObject({ port: 'blank', found: true });
    expect(selectCase({ v: null }, falsy)).toMatchObject({ port: 'default', found: true, actual: null });
    expect(selectCase({}, falsy)).toMatchObject({ port: 'default', found: false });
  });
});

describe('applyMap', () => {
  it('keeps only mapped keys, preserves null and falsy, and lists missing paths', () => {
    expect(applyMap(data, { a: 'zero', b: 'nothing', c: 'absent', d: 'flag' })).toEqual({
      output: { a: 0, b: null, d: false },
      missing: ['absent'],
    });
  });
});
