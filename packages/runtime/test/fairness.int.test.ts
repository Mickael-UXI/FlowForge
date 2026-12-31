/** R15: slow integrations of one workspace must not hold back another workspace's short task. */
import { randomUUID } from 'node:crypto';
import { membership, run, workspace } from '@flowforge/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advanceRun, createConnection, createRunQueue, createRunWorker, createWorkflow, relayOutbox, startRun } from '../src';
import { createHarness, loadModel, type Harness } from './harness';

const REDIS_URL = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379/9';
const SLOW_CALL_MS = 800;
const SLOW_RUNS = 8;

let h: Harness;
let queue: ReturnType<typeof createRunQueue>;
let queueName: string;
let worker: ReturnType<typeof createRunWorker> | undefined;

beforeEach(async () => {
  h = await createHarness();
  queueName = `fairness-${randomUUID()}`;
  queue = createRunQueue(REDIS_URL, queueName);
});
afterEach(async () => {
  await worker?.close();
  await queue.close();
  await h.close();
});

const order = (totalCentavos: number) => ({ pedidoId: 'P-1042', totalCentavos, canal: 'loja' });

const statusOf = async (runId: string) => (await h.db.select({ status: run.status }).from(run).where(eq(run.id, runId)))[0]!.status;

describe('sharing one worker between workspaces', () => {
  it('runs a short task of one workspace while another waits on slow calls (R15)', async () => {
    const slow = h.build('worker-slow', async () => {
      await new Promise((resolve) => setTimeout(resolve, SLOW_CALL_MS));
      return { transport: 'response', status: 200, body: { ok: true }, retryAfter: undefined, truncated: false, durationMs: SLOW_CALL_MS };
    });

    const busy = await h.flow(loadModel('triagem-pedidos'));
    const slowRuns: string[] = [];
    for (let i = 0; i < SLOW_RUNS; i += 1) slowRuns.push(await h.start(busy, { input: order(50_000) }));

    const other = { workspaceId: 'ws_outra', userId: h.scope.userId };
    await h.db.insert(workspace).values({ id: other.workspaceId, name: 'Outra', settings: { maskedKeys: [], retentionDays: 30 } });
    await h.db.insert(membership).values({ workspaceId: other.workspaceId, userId: other.userId, role: 'owner', canPublish: true, canUseCredentials: true });
    await createConnection(h.rt, { workspaceId: other.workspaceId, key: 'demo', name: 'Demonstração local', baseUrl: 'https://demo.local', supportsIdempotency: true, isDemo: true });
    const short = await createWorkflow(h.rt, { ...other, document: loadModel('triagem-pedidos') });
    const started = await startRun(h.rt, { ...other, workflowId: short.id, target: 'draft', intentKey: randomUUID(), input: order(100) });
    if (!started.ok) throw new Error(started.message);

    const begin = Date.now();
    worker = createRunWorker(REDIS_URL, (runId) => advanceRun(slow, runId), 5, queueName);
    await relayOutbox(h.rt, queue.publish);
    await expect.poll(() => statusOf(started.runId), { timeout: 10_000, interval: 10 }).toBe('succeeded');

    expect(Date.now() - begin).toBeLessThan(SLOW_CALL_MS);

    // Holding one workspace back must not strand its own work.
    await expect
      .poll(async () => (await Promise.all(slowRuns.map(statusOf))).filter((status) => status === 'succeeded').length, { timeout: 4_000 })
      .toBe(SLOW_RUNS);
  });
});
