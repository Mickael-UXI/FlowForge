import { callConnector } from '@flowforge/connectors';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cancelRun, createConnection, relayOutbox, resolveUncertain, retryRun, revokeConnection } from '../src';
import { createHarness, loadModel, loadScenarios, type Harness } from './harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const order = (totalCentavos: unknown) => ({ pedidoId: 'P-1042', totalCentavos, canal: 'loja' });

describe('order triage', () => {
  it('records a normal order without calling the API (T05)', async () => {
    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(49999) });
    await h.drain();
    expect((await h.getRun(runId)).status).toBe('succeeded');
    expect((await h.records(runId)).map((record) => [record.list, record.mode])).toEqual([['normal', 'test']]);
    expect(h.demo.snapshot(runId)).toEqual({ calls: 0, effects: 0 });
    const statuses = Object.fromEntries((await h.steps(runId)).map((step) => [step.nodeId, step.status]));
    expect(statuses).toMatchObject({ valor: 'succeeded', revisar: 'skipped', 'registro-pendencia': 'skipped' });
  });

  it('waits one second after a 503 and records one review (T06)', async () => {
    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(50000) });
    await h.drain();
    let current = await h.getRun(runId);
    expect(current.status).toBe('retry_scheduled');
    expect(current.leaseOwner).toBeNull();
    await h.advance(999);
    expect((await h.getRun(runId)).status).toBe('retry_scheduled');
    await h.advance(1);
    current = await h.getRun(runId);
    expect(current.status).toBe('succeeded');
    expect(current.waitTotalMs).toBe(1000);
    const attempts = await h.attempts(runId);
    expect(attempts.map((item) => [item.number, item.outcome, item.httpStatus])).toEqual([
      [1, 'retryable', 503],
      [2, 'success', 200],
    ]);
    const records = await h.records(runId);
    expect(records.map((record) => record.list)).toEqual(['revisao']);
    expect(records[0]!.value).toMatchObject({ pedidoId: 'P-1042', revisao: { id: 'rev-1' } });
    expect(h.demo.snapshot(runId)).toEqual({ calls: 2, effects: 1 });
  });

  it.each([
    ['indisponivel', 3, 503],
    ['rejeita', 1, 422],
  ])('handles the %s scenario through the error path (T07)', async (scenario, attempts, status) => {
    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(50000), demoScenario: scenario });
    await h.drain();
    await h.advance(1000);
    await h.advance(2000);
    const current = await h.getRun(runId);
    expect(current.status).toBe('completed_with_handling');
    expect(current.error).toMatchObject({ nodeId: 'revisar', httpStatus: status });
    expect(await h.attempts(runId)).toHaveLength(attempts);
    expect((await h.records(runId)).map((record) => record.list)).toEqual(['pendencias']);
    expect(h.demo.snapshot(runId).effects).toBe(0);
  });

  it('preserves zero, false and null and handles an absent field (T10)', async () => {
    const workflowId = await h.flow(loadModel('triagem-pedidos'));
    const zero = await h.start(workflowId, { input: order(0) });
    await h.drain();
    expect((await h.records(zero))[0]!.value).toMatchObject({ totalCentavos: 0 });
    const missing = await h.start(workflowId, { input: { pedidoId: 'P-2', pago: false, cupom: null } });
    await h.drain();
    const current = await h.getRun(missing);
    expect(current.status).toBe('completed_with_handling');
    expect((await h.records(missing))[0]).toMatchObject({ list: 'pendencias', value: { pago: false, cupom: null } });
  });

  it('starts one run per intent key', async () => {
    const workflowId = await h.flow(loadModel('triagem-pedidos'));
    const first = await h.start(workflowId, { input: order(1), intentKey: 'clique-1' });
    const again = await h.start(workflowId, { input: order(1), intentKey: 'clique-1' });
    const other = await h.start(workflowId, { input: order(1), intentKey: 'clique-2' });
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });
});

describe('cancel, retry and recovery', () => {
  it('does not start the next call after a cancel during the retry wait (T15)', async () => {
    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(50000) });
    await h.drain();
    await cancelRun(h.rt, { ...h.scope, runId });
    await cancelRun(h.rt, { ...h.scope, runId });
    await h.advance(60_000);
    expect((await h.getRun(runId)).status).toBe('cancelled');
    expect(h.demo.snapshot(runId).calls).toBe(1);
    expect((await h.attempts(runId))[0]!.outcome).toBe('retryable');
  });

  it('reuses the committed effect when the response is lost (T16)', async () => {
    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(50000), demoScenario: 'resposta-perdida' });
    await h.drain();
    expect((await h.getRun(runId)).status).toBe('succeeded');
    expect(h.demo.snapshot(runId)).toEqual({ calls: 1, effects: 1 });
    expect((await h.records(runId)).map((record) => record.list)).toEqual(['revisao']);
  });

  it('waits for a person when the provider cannot confirm (T16)', async () => {
    await createConnection(h.rt, { workspaceId: h.scope.workspaceId, key: 'sem-garantia', name: 'Sem garantia', baseUrl: 'https://demo.local', supportsIdempotency: false, isDemo: true });
    const model = loadModel('triagem-pedidos');
    model.nodes.find((node) => node.id === 'revisar')!.config.connectionKey = 'sem-garantia';
    const runId = await h.start(await h.flow(model), { input: order(50000), demoScenario: 'resposta-perdida' });
    await h.drain();
    await h.advance(60_000);
    expect((await h.getRun(runId)).status).toBe('awaiting_confirmation');
    expect(h.demo.snapshot(runId).calls).toBe(1);
    expect(await h.records(runId)).toHaveLength(0);
    await expect(retryRun(h.rt, { ...h.scope, runId, mode: 'resume' })).resolves.toMatchObject({ ok: false });
    await resolveUncertain(h.rt, { ...h.scope, runId, decision: 'applied' });
    await h.drain();
    expect((await h.getRun(runId)).status).toBe('succeeded');
    expect(h.demo.snapshot(runId).calls).toBe(1);
    expect((await h.records(runId)).map((record) => record.list)).toEqual(['revisao']);
  });

  it('recovers after the worker dies between the call and its record (T14, T16)', async () => {
    const workflowId = await h.flow(loadModel('triagem-pedidos'));
    const runId = await h.start(workflowId, { input: order(50000), demoScenario: 'estavel' });
    const dying = h.build('worker-morto', async (call, settings) => {
      await callConnector(call, settings);
      throw new Error('processo encerrado');
    });
    await expect(h.drain(dying)).rejects.toThrow('processo encerrado');
    h.clock.advance(5 * 60_000);
    await h.reconcile();
    await h.drain();
    expect((await h.getRun(runId)).status).toBe('succeeded');
    expect(h.demo.snapshot(runId)).toEqual({ calls: 1, effects: 1 });
    expect(await h.records(runId)).toHaveLength(1);
  });

  it('keeps the persisted intent while the queue is down (T22)', async () => {
    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(1) });
    await expect(
      relayOutbox(h.rt, async () => {
        throw new Error('fila fora do ar');
      }),
    ).rejects.toThrow('fila fora do ar');
    expect((await h.getRun(runId)).status).toBe('queued');
    await h.drain();
    expect((await h.getRun(runId)).status).toBe('succeeded');
    expect(await h.records(runId)).toHaveLength(1);
  });

  it('survives a restart during a durable wait (T14)', async () => {
    const runId = await h.start(await h.flow(loadModel('lembrete')), { input: { titulo: 'Ligar' } });
    await h.drain();
    const waiting = await h.getRun(runId);
    expect(waiting.status).toBe('waiting');
    expect(waiting.leaseOwner).toBeNull();
    const restarted = h.build('worker-b');
    await h.advance(60_000, restarted);
    expect((await h.getRun(runId)).status).toBe('succeeded');
    expect(await h.records(runId)).toHaveLength(1);
  });

  it('resumes from the failure without repeating confirmed effects', async () => {
    const model = loadModel('triagem-pedidos');
    model.edges = model.edges.filter((edge) => edge.sourcePort !== 'error');
    model.nodes = model.nodes.filter((node) => node.id !== 'registro-pendencia');
    const workflowId = await h.flow(model);
    const failed = await h.start(workflowId, { input: order(50000), demoScenario: 'rejeita' });
    await h.drain();
    expect((await h.getRun(failed)).status).toBe('failed');
    const resumed = await retryRun(h.rt, { ...h.scope, runId: failed, mode: 'resume', demoScenario: 'estavel' });
    expect(resumed.ok).toBe(true);
    await h.drain();
    const runId = resumed.ok ? resumed.runId : '';
    const current = await h.getRun(runId);
    expect(current).toMatchObject({ status: 'succeeded', originRunId: failed, retryMode: 'resume', effectScope: failed });
    expect((await h.steps(runId)).map((step) => step.nodeId)).toEqual(expect.arrayContaining(['evento', 'valor', 'revisar', 'registro-revisao']));
  });

  it('keeps a revoked credential revoked (T19)', async () => {
    await createConnection(h.rt, { workspaceId: h.scope.workspaceId, key: 'com-token', name: 'Com token', baseUrl: 'https://demo.local', authType: 'bearer', secret: 'token-sintetico', supportsIdempotency: true, isDemo: true });
    const model = loadModel('triagem-pedidos');
    model.nodes.find((node) => node.id === 'revisar')!.config.connectionKey = 'com-token';
    const workflowId = await h.flow(model);
    const runId = await h.start(workflowId, { input: order(50000), demoScenario: 'estavel' });
    await revokeConnection(h.rt, { ...h.scope, key: 'com-token' });
    await h.drain();
    const current = await h.getRun(runId);
    expect(current.status).toBe('completed_with_handling');
    expect(current.error?.message).toMatch(/revogada/i);
    expect(h.demo.snapshot(runId).calls).toBe(0);
    expect(JSON.stringify([current, await h.steps(runId), await h.attempts(runId)])).not.toContain('token-sintetico');
  });
});

describe('template kit on the real executor (T21)', () => {
  it.each(loadScenarios())('$id', async (scenario) => {
    const workflowId = await h.flow(loadModel(scenario.model));
    const runId = await h.start(workflowId, { input: scenario.input, demoScenario: scenario.id });
    await h.drain();
    for (const wait of [1000, 2000, 60_000, 300_000]) await h.advance(wait);
    const current = await h.getRun(runId);
    expect(current.status).toBe(scenario.expect.status);
    const records = await h.records(runId);
    expect(records.map((record) => record.list)).toEqual([scenario.expect.list]);
    expect(h.demo.snapshot(runId).calls).toBe(scenario.expect.httpCalls);
    expect(current.waitTotalMs).toBe(scenario.expect.waitSeconds * 1000);
    for (const [path, value] of Object.entries(scenario.expect.fields)) {
      const found = path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], records[0]!.value);
      expect(found, path).toBe(value);
    }
  });
});
