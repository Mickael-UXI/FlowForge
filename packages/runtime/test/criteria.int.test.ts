/** Review criteria that no other suite proves on the real executor. */
import { randomUUID } from 'node:crypto';
import { callConnector } from '@flowforge/connectors';
import { membership, scheduleOccurrence, triggerBinding, workspace } from '@flowforge/db';
import { nextOccurrences, type FlowDocument } from '@flowforge/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advanceRun, createWorkflow, publishWorkflow, receiveWebhook, relayOutbox, schedulerTick } from '../src';
import { createHarness, loadModel, type Harness } from './harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const order = (totalCentavos: number) => ({ pedidoId: 'P-1042', totalCentavos, canal: 'loja' });

describe('deliveries across workspaces', () => {
  it('counts the same external event once in each workspace (R07)', async () => {
    const other = { workspaceId: 'ws_outra', userId: h.scope.userId };
    await h.db.insert(workspace).values({ id: other.workspaceId, name: 'Outra', settings: { maskedKeys: [], retentionDays: 30 } });
    await h.db.insert(membership).values({ workspaceId: other.workspaceId, userId: other.userId, role: 'owner', canPublish: true, canUseCredentials: true });

    const hook = async (scope: typeof other) => {
      const flow = await createWorkflow(h.rt, { ...scope, document: loadModel('lembrete') });
      const document = structuredClone(loadModel('lembrete'));
      document.nodes[0] = { id: document.nodes[0]!.id, type: 'trigger.webhook', label: 'Evento', position: document.nodes[0]!.position, config: { event: 'ensaio' } };
      const target = await createWorkflow(h.rt, { ...scope, document });
      const published = await publishWorkflow(h.rt, { ...scope, workflowId: target.id });
      if (!published.ok) throw new Error(JSON.stringify(published.report.errors));
      expect(flow.id).not.toBe(target.id);
      const { publicId, secret } = published.webhook!;
      const body = JSON.stringify({ titulo: 'Ligar' });
      return () => receiveWebhook(h.rt, { publicId, headers: h.signed(secret!, 'entrega-1', body), rawBody: body });
    };

    const first = await (await hook(h.scope))();
    const second = await (await hook(other))();
    expect([first.status, second.status]).toEqual([202, 202]);
    expect(second.body.runId).not.toBe(first.body.runId);
  });
});

describe('failing error handler', () => {
  const block = (id: string, type: FlowDocument['nodes'][number]['type'], x: number, config: Record<string, unknown>) => ({
    id,
    type,
    label: id,
    position: { x, y: 0 },
    config,
  });
  const call = (id: string, x: number) => block(id, 'action.http', x, { connectionKey: 'demo', method: 'POST', path: '/revisoes', as: id });
  const link = (source: string, sourcePort: string, target: string) => ({ id: `${source}-${target}`, source, sourcePort, target, targetPort: 'in' });

  it('ends as failed with the first cause and the second error beside it (R09)', async () => {
    const document: FlowDocument = {
      format: 'flowforge',
      schemaVersion: 1,
      id: 'tratamento',
      name: 'Tratamento que falha',
      summary: '',
      category: 'Ensaio',
      locale: 'pt-BR',
      nodes: [
        block('inicio', 'trigger.manual', 0, { sample: {} }),
        call('principal', 300),
        call('socorro', 600),
        block('guardar', 'action.record', 900, { list: 'ensaio' }),
      ],
      edges: [link('inicio', 'out', 'principal'), link('principal', 'out', 'guardar'), link('principal', 'error', 'socorro'), link('socorro', 'out', 'guardar')],
    };
    const runId = await h.start(await h.flow(document), { demoScenario: 'rejeita' });
    await h.drain();

    const finished = await h.getRun(runId);
    expect(finished.status).toBe('failed');
    expect(finished.error).toMatchObject({ nodeId: 'principal', httpStatus: 422, handlerError: { nodeId: 'socorro' } });
    expect(await h.records(runId)).toHaveLength(0);
  });
});

describe('a worker that lost its step', () => {
  it('cannot overwrite what the new owner did (R10)', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const calling = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const slow = h.build('worker-lento', async (request, settings) => {
      entered();
      await held;
      return callConnector(request, settings);
    });

    const runId = await h.start(await h.flow(loadModel('triagem-pedidos')), { input: order(50_000), demoScenario: 'estavel' });
    const jobs: string[] = [];
    await relayOutbox(h.rt, async (_job, id) => void jobs.push(id));
    const late = advanceRun(slow, jobs[0]!);
    await calling;

    // The lease runs out and another worker finishes the run.
    h.clock.advance(5 * 60_000);
    await h.reconcile();
    await h.drain();
    const finished = await h.getRun(runId);
    expect(finished.status).toBe('succeeded');

    release();
    await late;
    expect(await h.getRun(runId)).toMatchObject({ status: 'succeeded', revision: finished.revision, finishedAt: finished.finishedAt });
    expect(await h.records(runId)).toHaveLength(1);
    expect(h.demo.snapshot(runId).effects).toBe(1);
  });
});

describe('changing a schedule', () => {
  it('drops the occurrence already planned and matches the new preview (R11)', async () => {
    const model = loadModel('estoque-diario');
    Object.assign(model.nodes[0]!.config, { cron: '*/15 * * * *' });
    const workflowId = await h.flow(model);
    await h.publish(workflowId);
    const planned = async () => (await h.db.select().from(triggerBinding))[0]!.nextRunAt!.toISOString();
    expect(await planned()).toBe('2026-03-02T12:15:00.000Z');

    const changed = structuredClone(model);
    Object.assign(changed.nodes[0]!.config, { cron: '0 18 * * *', timezone: 'America/Sao_Paulo' });
    const { saveDraft } = await import('../src');
    await saveDraft(h.rt, { ...h.scope, workflowId, document: changed, baseRevision: 1 });
    await h.publish(workflowId);

    const preview = nextOccurrences('0 18 * * *', 'America/Sao_Paulo', h.clock.now(), 1)[0]!.toISOString();
    expect(await planned()).toBe(preview);

    h.clock.set('2026-03-02T12:15:05.000Z');
    await schedulerTick(h.rt);
    expect(await h.db.select().from(scheduleOccurrence)).toHaveLength(0);
  });
});

export const unused = randomUUID;
