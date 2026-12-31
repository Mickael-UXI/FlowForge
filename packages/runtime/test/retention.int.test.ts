import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyRetention, retryRun } from '../src';
import { createHarness, loadModel, type Harness } from './harness';

const DAY_MS = 86_400_000;
let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('retention', () => {
  it('removes old payloads, keeps the history readable and leaves recent runs alone', async () => {
    const workflowId = await h.flow(loadModel('triagem-pedidos'));
    const order = { pedidoId: 'P-1042', totalCentavos: 49999, canal: 'loja' };
    const old = await h.start(workflowId, { input: order });
    await h.drain();
    h.clock.advance(31 * DAY_MS);
    const recent = await h.start(workflowId, { input: order });
    await h.drain();

    expect(await applyRetention(h.rt)).toBe(1);

    const removed = await h.getRun(old);
    expect(removed).toMatchObject({ status: 'succeeded', input: null });
    expect(removed.payloadRemovedAt).not.toBeNull();
    const steps = await h.steps(old);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((step) => step.input === null && step.output === null)).toBe(true);
    expect(await h.records(old)).toHaveLength(1);
    expect((await h.getRun(recent)).input).toEqual(order);

    expect(await retryRun(h.rt, { ...h.scope, runId: old, mode: 'rerun' })).toMatchObject({ ok: false });
    expect(await applyRetention(h.rt)).toBe(0);
  });
});
