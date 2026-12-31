import { describe, expect, it } from 'vitest';
import { evaluateNode } from '../src';
import { node } from './fixtures';

describe('evaluateNode', () => {
  it('routes a condition and explains the decision', () => {
    const check = node('check', 'flow.if', { path: 'totalCentavos', op: 'gte', value: 50000 });
    expect(evaluateNode(check, { totalCentavos: 49999 })).toMatchObject({
      kind: 'route',
      port: 'false',
      detail: { path: 'totalCentavos', op: 'gte', expected: 50000, actual: 49999, actualType: 'number', result: false },
    });
  });

  it('turns an absent compared field into an input failure', () => {
    const check = node('check', 'flow.if', { path: 'totalCentavos', op: 'gte', value: 50000 });
    expect(evaluateNode(check, {})).toMatchObject({ kind: 'fail', errorClass: 'invalid_input' });
  });

  it('builds an HTTP request from mapped fields', () => {
    const call = node('call', 'action.http', {
      connectionKey: 'demo',
      method: 'POST',
      path: '/revisoes',
      body: { pedido: 'pedidoId', total: 'totalCentavos' },
      query: { canal: 'canal' },
      as: 'revisao',
    });
    expect(evaluateNode(call, { pedidoId: 'P-1', totalCentavos: 0, canal: 'loja' })).toMatchObject({
      kind: 'http',
      request: {
        connectionKey: 'demo',
        method: 'POST',
        path: '/revisoes',
        query: { canal: 'loja' },
        body: { pedido: 'P-1', total: 0 },
        as: 'revisao',
        timeoutMs: 10000,
        maxAttempts: 3,
        baseDelayMs: 1000,
      },
    });
  });

  it('records the current data and asks to wait without blocking', () => {
    expect(evaluateNode(node('keep', 'action.record', { list: 'entradas' }), { a: 1 })).toMatchObject({
      kind: 'record',
      list: 'entradas',
      value: { a: 1 },
    });
    expect(evaluateNode(node('pause', 'flow.wait', { seconds: 60 }), { a: 1 })).toMatchObject({ kind: 'wait', seconds: 60 });
  });
});
