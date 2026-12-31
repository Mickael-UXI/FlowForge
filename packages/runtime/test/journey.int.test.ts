/** The review journey on the published "order triage" model, checkpoints A to H. */
import { callConnector } from '@flowforge/connectors';
import { compareRuns } from '@flowforge/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { receiveWebhook, restoreVersion, saveDraft, type Runtime } from '../src';
import { createHarness, loadModel, type Harness } from './harness';

/** How the review service behaves for each order; any other order is answered at once. */
const SERVICE: Record<string, string> = { 'P-B': 'demonstracao', 'P-D': 'indisponivel', 'P-E': 'rejeita' };
const REVIEW_THRESHOLD = 50_000;

let h: Harness;
let rt: Runtime;
beforeEach(async () => {
  h = await createHarness();
  rt = h.build('worker-jornada', (request, settings) => {
    const { pedidoId } = request.request.body as { pedidoId: string };
    return callConnector({ ...request, demo: { scenario: SERVICE[pedidoId] ?? 'estavel', runKey: request.demo!.runKey } }, settings);
  });
});
afterEach(async () => {
  await h.close();
});

describe('order triage journey', () => {
  it('keeps versions, attempts, effects and history consistent from A to H', async () => {
    const workflowId = await h.flow(loadModel('triagem-pedidos'));
    const published = await h.publish(workflowId);
    const { publicId, secret } = published.webhook!;

    const send = async (pedidoId: string, totalCentavos: number, eventId = `evento-${pedidoId}`) => {
      const body = JSON.stringify({ pedidoId, totalCentavos, canal: 'loja' });
      const response = await receiveWebhook(rt, { publicId, headers: h.signed(secret!, eventId, body), rawBody: body });
      // Retries wait in virtual time, so move the clock until nothing is left.
      for (let step = 0; step < 4; step += 1) await h.advance(60_000, rt);
      return { response, runId: String(response.body.runId) };
    };
    const outcome = async (runId: string) => {
      const row = await h.getRun(runId);
      return {
        status: row.status,
        version: row.versionNumber,
        lists: (await h.records(runId)).map((record) => record.list),
        calls: h.demo.snapshot(runId).calls,
        effects: h.demo.snapshot(runId).effects,
      };
    };

    const a = await send('P-A', REVIEW_THRESHOLD - 1);
    expect(await outcome(a.runId)).toEqual({ status: 'succeeded', version: 1, lists: ['normal'], calls: 0, effects: 0 });

    const b = await send('P-B', REVIEW_THRESHOLD);
    expect(await outcome(b.runId)).toEqual({ status: 'succeeded', version: 1, lists: ['revisao'], calls: 2, effects: 1 });
    expect((await h.attempts(b.runId)).map((item) => item.httpStatus)).toEqual([503, 200]);

    const c = await send('P-B', REVIEW_THRESHOLD);
    expect(c.response).toMatchObject({ status: 200, body: { duplicate: true, runId: b.runId } });
    expect(await outcome(b.runId)).toMatchObject({ lists: ['revisao'], calls: 2, effects: 1 });

    const d = await send('P-D', 78_000);
    expect(await outcome(d.runId)).toEqual({ status: 'completed_with_handling', version: 1, lists: ['pendencias'], calls: 3, effects: 0 });

    const e = await send('P-E', 70_000);
    expect(await outcome(e.runId)).toEqual({ status: 'completed_with_handling', version: 1, lists: ['pendencias'], calls: 1, effects: 0 });
    expect((await h.getRun(e.runId)).error).toMatchObject({ nodeId: 'revisar', httpStatus: 422 });

    // A to E: four runs, six calls, one confirmed effect, one normal, one review, two pending.
    const soFar = await h.allRecords();
    expect(new Set(soFar.map((record) => record.runId)).size).toBe(4);
    expect(h.demo.snapshot()).toEqual({ calls: 6, effects: 1 });
    expect(soFar.map((record) => record.list).sort()).toEqual(['normal', 'pendencias', 'pendencias', 'revisao']);

    // F: an unpublished edit does not reach new events.
    const edited = loadModel('triagem-pedidos');
    edited.nodes.find((node) => node.id === 'valor')!.config.value = 75_000;
    await saveDraft(h.rt, { ...h.scope, workflowId, document: edited, baseRevision: 1 });
    const f = await send('P-F', REVIEW_THRESHOLD);
    expect(await outcome(f.runId)).toMatchObject({ version: 1, lists: ['revisao'] });

    // G: once published, the same value takes the normal path, and the comparison says where.
    expect((await h.publish(workflowId)).number).toBe(2);
    const g = await send('P-G', REVIEW_THRESHOLD);
    expect(await outcome(g.runId)).toMatchObject({ version: 2, lists: ['normal'], calls: 0 });
    const side = async (runId: string) => ({
      document: (await h.getRun(runId)).snapshot,
      steps: (await h.steps(runId)).filter((step) => step.status !== 'skipped'),
    });
    expect(compareRuns(await side(f.runId), await side(g.runId)).divergence).toMatchObject({ nodeId: 'valor', reason: 'decision' });

    // H: restoring the first version publishes a third one and leaves the history alone.
    const before = await Promise.all([a, b, d, e, f, g].map((item) => outcome(item.runId)));
    await restoreVersion(h.rt, { ...h.scope, workflowId, number: 1 });
    expect((await h.publish(workflowId)).number).toBe(3);
    const last = await send('P-H', REVIEW_THRESHOLD);
    expect(await outcome(last.runId)).toMatchObject({ version: 3, lists: ['revisao'] });
    expect(await Promise.all([a, b, d, e, f, g].map((item) => outcome(item.runId)))).toEqual(before);
  });
});
