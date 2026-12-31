import { eq } from 'drizzle-orm';
import { run, scheduleOccurrence, triggerBinding, workflow } from '@flowforge/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { receiveWebhook, saveDraft, schedulerTick, setFlowState } from '../src';
import { createHarness, loadModel, type Harness } from './harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const runs = () => h.db.select().from(run);
const body = (totalCentavos: number) => JSON.stringify({ pedidoId: 'P-1042', totalCentavos, canal: 'loja' });

async function publishedWebhook() {
  const workflowId = await h.flow(loadModel('triagem-pedidos'));
  const published = await h.publish(workflowId);
  const publicId = published.webhook!.publicId;
  const secret = published.webhook!.secret!;
  const send = (eventId: string, payload: string, headers = h.signed(secret, eventId, payload)) =>
    receiveWebhook(h.rt, { publicId, headers, rawBody: payload });
  return { workflowId, send, secret, publicId };
}

describe('webhook delivery (T08)', () => {
  it('creates one run per event and returns it again on redelivery', async () => {
    const { send } = await publishedWebhook();
    const first = await send('evt-1', body(100));
    expect(first.status).toBe(202);
    const again = await send('evt-1', body(100));
    expect(again).toMatchObject({ status: 200, body: { duplicate: true, runId: first.body.runId } });
    const conflict = await send('evt-1', body(200));
    expect(conflict).toMatchObject({ status: 409, body: { code: 'event_conflict' } });
    await h.drain();
    expect(await runs()).toHaveLength(1);
    expect((await h.allRecords()).map((record) => record.mode)).toEqual(['live']);
  });

  it('accepts nothing from an invalid origin', async () => {
    const { send, publicId } = await publishedWebhook();
    const forged = await send('evt-2', body(100), h.signed('segredo-errado', 'evt-2', body(100)));
    expect(forged.status).toBe(401);
    const unsigned = await receiveWebhook(h.rt, { publicId, headers: {}, rawBody: body(1) });
    expect(unsigned.status).toBe(401);
    const stale = h.signed('x', 'evt-3', body(1));
    h.clock.advance(10 * 60_000);
    expect((await send('evt-3', body(1), stale)).status).toBe(401);
    expect(await receiveWebhook(h.rt, { publicId: 'nao-existe', headers: {}, rawBody: '{}' })).toMatchObject({ status: 404 });
    expect((await send('evt-4', 'não é json')).status).toBe(400);
    expect(await runs()).toHaveLength(0);
  });
});

describe('versions (T09)', () => {
  it('keeps the old version for a run in flight and ignores draft edits', async () => {
    const { workflowId, send } = await publishedWebhook();
    const inflight = await send('evt-a', body(50000));
    await h.drain();

    const edited = loadModel('triagem-pedidos');
    edited.nodes.find((node) => node.id === 'valor')!.config.value = 75000;
    await saveDraft(h.rt, { ...h.scope, workflowId, document: edited, baseRevision: 1 });
    const beforePublish = await send('evt-b', body(50000));
    expect((await h.getRun(String(beforePublish.body.runId))).versionNumber).toBe(1);

    const second = await h.publish(workflowId);
    expect(second.number).toBe(2);
    await h.advance(1000);
    expect((await h.getRun(String(inflight.body.runId)))).toMatchObject({ status: 'succeeded', versionNumber: 1 });

    const next = await send('evt-c', body(50000));
    await h.drain();
    expect((await h.getRun(String(next.body.runId))).versionNumber).toBe(2);
    expect((await h.records(String(next.body.runId))).map((record) => record.list)).toEqual(['normal']);
  });

  it('stops new runs after deactivation', async () => {
    const { workflowId, send } = await publishedWebhook();
    await setFlowState(h.rt, { ...h.scope, workflowId, action: 'deactivate' });
    expect(await send('evt-z', body(1))).toMatchObject({ status: 409, body: { code: 'flow_inactive' } });
    expect(await runs()).toHaveLength(0);
  });

  it('refuses to publish an invalid draft and keeps it editable (T03)', async () => {
    const broken = loadModel('triagem-pedidos');
    broken.edges = broken.edges.filter((edge) => !(edge.source === 'valor' && edge.sourcePort === 'false'));
    const workflowId = await h.flow(broken);
    await expect(h.publish(workflowId)).rejects.toThrow(/dead_end/);
    const [row] = await h.db.select().from(workflow).where(eq(workflow.id, workflowId));
    expect(row).toMatchObject({ status: 'draft', activeVersionId: null });
  });
});

async function publishedSchedule(patch: Record<string, unknown> = {}) {
  const model = loadModel('estoque-diario');
  Object.assign(model.nodes[0]!.config, { cron: '*/15 * * * *', ...patch });
  const workflowId = await h.flow(model);
  await h.publish(workflowId);
  return workflowId;
}

const occurrences = () => h.db.select().from(scheduleOccurrence).orderBy(scheduleOccurrence.nominalAt);

describe('scheduler', () => {
  it('fires one occurrence once, even with two schedulers (T12)', async () => {
    await publishedSchedule();
    h.clock.set('2026-03-02T12:15:05.000Z');
    const other = h.build('scheduler-b');
    await Promise.all([schedulerTick(h.rt), schedulerTick(other)]);
    await schedulerTick(other);
    expect(await occurrences()).toHaveLength(1);
    expect(await runs()).toHaveLength(1);
    const [created] = await runs();
    expect(created).toMatchObject({ mode: 'live', triggerKind: 'schedule', input: { agendadoPara: '2026-03-02T12:15:00.000Z', fuso: 'America/Sao_Paulo' } });
  });

  it('does not catch up after a pause (T13)', async () => {
    const workflowId = await publishedSchedule();
    await setFlowState(h.rt, { ...h.scope, workflowId, action: 'pause' });
    h.clock.set('2026-03-02T15:00:00.000Z');
    await schedulerTick(h.rt);
    await setFlowState(h.rt, { ...h.scope, workflowId, action: 'resume' });
    await schedulerTick(h.rt);
    expect(await runs()).toHaveLength(0);
    const [binding] = await h.db.select().from(triggerBinding);
    expect(binding!.nextRunAt!.toISOString()).toBe('2026-03-02T15:15:00.000Z');
  });

  it.each([
    ['skip', 0, ['skipped_missed']],
    ['run_last', 1, ['fired']],
  ])('applies the missed=%s policy after downtime, without backlog (T13)', async (missed, created, latestStatus) => {
    await publishedSchedule({ missed });
    h.clock.set('2026-03-02T13:05:00.000Z');
    await schedulerTick(h.rt);
    expect(await runs()).toHaveLength(created);
    const rows = await occurrences();
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(rows.at(-1)!.status).toBe(latestStatus[0]);
    expect(rows.at(-1)!.nominalAt.toISOString()).toBe('2026-03-02T13:00:00.000Z');
  });

  it('skips an overlapping occurrence while the previous run is active', async () => {
    await publishedSchedule({ overlap: 'skip' });
    h.clock.set('2026-03-02T12:15:01.000Z');
    await schedulerTick(h.rt);
    h.clock.set('2026-03-02T12:30:01.000Z');
    await schedulerTick(h.rt);
    expect((await occurrences()).map((row) => row.status)).toEqual(['fired', 'skipped_overlap']);
    expect(await runs()).toHaveLength(1);
  });
});
