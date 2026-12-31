import { outputRecord, run, stepRun, triggerBinding, workflow, workspace } from '@flowforge/db';
import { compareRuns, describeSchedule, isTerminal, type CompareResponse, type Dashboard } from '@flowforge/engine';
import { cancelRun, DomainError, resolveUncertain, retryRun } from '@flowforge/runtime';
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Access, Services } from '../context';
import { decodeCursor, encodeCursor } from '../cursor';
import { eventsAfter, findRun, flowSummaries, loadRunDetail, modeMetrics, runSummaries, toRecordView } from '../queries';

const params = z.object({ id: z.string() });
const workspaceQuery = z.object({ workspace: z.string().optional() });
const STREAM = { pollMs: 400, heartbeatMs: 15_000, recheckMs: 5_000 };

export function runRoutes(app: FastifyInstance, services: Services, access: Access) {
  const { rt } = services;
  const db = rt.db;
  const routes = app.withTypeProvider<ZodTypeProvider>();

  const maskedKeys = async (workspaceId: string) => {
    const [row] = await db.select({ settings: workspace.settings }).from(workspace).where(eq(workspace.id, workspaceId));
    return row!.settings.maskedKeys;
  };

  routes.get(
    '/v1/runs',
    {
      schema: {
        querystring: workspaceQuery.extend({
          workflowId: z.string().optional(),
          status: z
            .enum(['queued', 'running', 'waiting', 'retry_scheduled', 'cancel_requested', 'cancelled', 'succeeded', 'completed_with_handling', 'failed', 'awaiting_confirmation'])
            .optional(),
          mode: z.enum(['test', 'live']).optional(),
          trigger: z.enum(['manual', 'webhook', 'schedule']).optional(),
          version: z.coerce.number().int().optional(),
          from: z.coerce.date().optional(),
          to: z.coerce.date().optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(30),
        }),
      },
    },
    async (request) => {
      const member = await access.member(request);
      const query = request.query;
      const cursor = decodeCursor(query.cursor);
      const filters: (SQL | undefined)[] = [
        eq(run.workspaceId, member.workspaceId),
        query.workflowId ? eq(run.workflowId, query.workflowId) : undefined,
        query.status ? eq(run.status, query.status) : undefined,
        query.mode ? eq(run.mode, query.mode) : undefined,
        query.trigger ? eq(run.triggerKind, query.trigger) : undefined,
        query.version ? eq(run.versionNumber, query.version) : undefined,
        query.from ? gte(run.queuedAt, query.from) : undefined,
        query.to ? lte(run.queuedAt, query.to) : undefined,
        cursor ? or(lt(run.queuedAt, cursor.at), and(eq(run.queuedAt, cursor.at), lt(run.id, cursor.id))) : undefined,
      ];
      const rows = await runSummaries(db, and(...filters), query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: page.map((item) => item.summary),
        nextCursor: rows.length > query.limit && last ? encodeCursor(last.row.queuedAt, last.row.id) : null,
      };
    },
  );

  routes.get('/v1/runs/:id', { schema: { params } }, async (request) => {
    const member = await access.member(request);
    return loadRunDetail(db, member.workspaceId, request.params.id, await maskedKeys(member.workspaceId));
  });

  routes.get(
    '/v1/runs/:id/events',
    { schema: { params, querystring: workspaceQuery.extend({ after: z.coerce.number().int().min(0).default(0) }) } },
    async (request) => {
      const member = await access.member(request);
      await findRun(db, member.workspaceId, request.params.id);
      return { items: await eventsAfter(db, request.params.id, request.query.after) };
    },
  );

  // Server-sent events, ordered by sequence and resumable with Last-Event-ID.
  routes.get(
    '/v1/runs/:id/stream',
    { schema: { params, querystring: workspaceQuery.extend({ after: z.coerce.number().int().min(0).default(0) }) } },
    async (request, reply) => {
      const member = await access.member(request);
      const runId = request.params.id;
      await findRun(db, member.workspaceId, runId);
      const resume = Number(request.headers['last-event-id']);
      let after = Number.isInteger(resume) && resume > request.query.after ? resume : request.query.after;

      reply.hijack();
      const response = reply.raw;
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
        connection: 'keep-alive',
      });
      let open = true;
      request.raw.on('close', () => {
        open = false;
      });
      let lastBeat = Date.now();
      let lastCheck = Date.now();
      response.write('retry: 2000\n\n');

      try {
        while (open) {
          // Access can be revoked while the stream is open.
          if (Date.now() - lastCheck > STREAM.recheckMs) {
            await access.member(request);
            lastCheck = Date.now();
          }
          const [state] = await db.select({ status: run.status, seq: run.seq }).from(run).where(eq(run.id, runId));
          if (!state) break;
          const events = state.seq > after ? await eventsAfter(db, runId, after) : [];
          for (const event of events) {
            response.write(`id: ${event.seq}\nevent: run\ndata: ${JSON.stringify(event)}\n\n`);
            after = event.seq;
          }
          if (isTerminal(state.status) && after >= state.seq) {
            response.write('event: end\ndata: {}\n\n');
            break;
          }
          if (Date.now() - lastBeat > STREAM.heartbeatMs) {
            response.write(': ping\n\n');
            lastBeat = Date.now();
          }
          if (!events.length) await new Promise((resolve) => setTimeout(resolve, STREAM.pollMs));
        }
      } catch {
        response.write('event: denied\ndata: {}\n\n');
      } finally {
        response.end();
      }
    },
  );

  const mayControl = async (request: Parameters<Access['member']>[0], runId: string) => {
    const member = await access.member(request);
    const found = await findRun(db, member.workspaceId, runId);
    if (found.run.mode === 'test') access.require(member, member.grants.role === 'operator' ? 'operate' : 'test');
    else if (!member.grants.canPublish) access.require(member, 'operate');
    return { member, found };
  };

  routes.post('/v1/runs/:id/cancel', { schema: { params } }, async (request) => {
    const { member } = await mayControl(request, request.params.id);
    return cancelRun(rt, { ...member, runId: request.params.id });
  });

  /** Actions that would happen again when a run is executed from the start. */
  const repeatable = (snapshot: { nodes: { id: string; type: string; label: string }[] }) =>
    snapshot.nodes.filter((node) => node.type === 'action.http' || node.type === 'action.record').map((node) => ({ nodeId: node.id, label: node.label, type: node.type }));

  routes.get('/v1/runs/:id/retry-preview', { schema: { params } }, async (request) => {
    const { found } = await mayControl(request, request.params.id);
    const steps = await db.select().from(stepRun).where(eq(stepRun.runId, found.run.id)).orderBy(asc(stepRun.position));
    const stopped = steps.find((step) => step.status === 'failed') ?? steps.find((step) => step.status === 'cancelled');
    return {
      resume: stopped ? { nodeId: stopped.nodeId, label: stopped.label } : null,
      rerunActions: repeatable(found.run.snapshot),
      mode: found.run.mode,
    };
  });

  routes.post(
    '/v1/runs/:id/retry',
    { schema: { params, body: z.object({ mode: z.enum(['resume', 'rerun']), confirm: z.boolean().default(false), demoScenario: z.string().max(60).optional() }) } },
    async (request, reply) => {
      const { member, found } = await mayControl(request, request.params.id);
      const { mode, confirm, demoScenario } = request.body;
      if (mode === 'rerun' && !confirm && repeatable(found.run.snapshot).length) {
        throw new DomainError('confirmation_required', 'Executar de novo repete as ações do fluxo. Confirme para continuar.', 409, {
          actions: repeatable(found.run.snapshot),
        });
      }
      const result = await retryRun(rt, { ...member, runId: found.run.id, mode, demoScenario: services.config.demo ? demoScenario : undefined });
      if (!result.ok) throw new DomainError('not_retryable', result.message, 409);
      return reply.status(202).send({ runId: result.runId });
    },
  );

  routes.post('/v1/runs/:id/resolve', { schema: { params, body: z.object({ decision: z.enum(['applied', 'resend']) }) } }, async (request) => {
    const { member } = await mayControl(request, request.params.id);
    await resolveUncertain(rt, { ...member, runId: request.params.id, decision: request.body.decision });
    return { ok: true };
  });

  routes.get('/v1/compare', { schema: { querystring: workspaceQuery.extend({ left: z.string(), right: z.string() }) } }, async (request) => {
    const member = await access.member(request);
    const masked = await maskedKeys(member.workspaceId);
    const [left, right] = await Promise.all([
      loadRunDetail(db, member.workspaceId, request.query.left, masked),
      loadRunDetail(db, member.workspaceId, request.query.right, masked),
    ]);
    if (left.workflowId !== right.workflowId) throw new DomainError('different_flows', 'Compare duas execuções do mesmo fluxo.');
    const side = (detail: typeof left) => ({
      document: detail.document,
      steps: detail.steps.filter((step) => step.status !== 'skipped'),
    });
    const summary = ({ document: _d, input: _i, error: _e, steps: _s, records: _r, lastSeq: _l, payloadRemoved: _p, actions: _a, ...rest }: typeof left) => rest;
    const response: CompareResponse = {
      left: summary(left),
      right: summary(right),
      comparison: compareRuns(side(left), side(right)),
      inputs: { left: left.input, right: right.input },
      records: { left: left.records, right: right.records },
    };
    return response;
  });

  routes.get(
    '/v1/records',
    {
      schema: {
        querystring: workspaceQuery.extend({
          list: z.string().max(60).optional(),
          mode: z.enum(['test', 'live']).optional(),
          workflowId: z.string().optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(30),
        }),
      },
    },
    async (request) => {
      const member = await access.member(request);
      const query = request.query;
      const cursor = decodeCursor(query.cursor);
      const scope = eq(outputRecord.workspaceId, member.workspaceId);
      const rows = await db
        .select()
        .from(outputRecord)
        .where(
          and(
            scope,
            query.list ? eq(outputRecord.list, query.list) : undefined,
            query.mode ? eq(outputRecord.mode, query.mode) : undefined,
            query.workflowId ? eq(outputRecord.workflowId, query.workflowId) : undefined,
            cursor ? or(lt(outputRecord.createdAt, cursor.at), and(eq(outputRecord.createdAt, cursor.at), lt(outputRecord.id, cursor.id))) : undefined,
          ),
        )
        .orderBy(desc(outputRecord.createdAt), desc(outputRecord.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      const lists = await db
        .select({ list: outputRecord.list, mode: outputRecord.mode, total: sql<number>`count(*)::int` })
        .from(outputRecord)
        .where(scope)
        .groupBy(outputRecord.list, outputRecord.mode)
        .orderBy(outputRecord.list);
      return {
        items: page.map(toRecordView),
        nextCursor: rows.length > query.limit && last ? encodeCursor(last.createdAt, last.id) : null,
        lists,
      };
    },
  );

  routes.get('/v1/dashboard', async (request) => {
    const member = await access.member(request);
    const scope = eq(run.workspaceId, member.workspaceId);
    const days = 7;
    const since = new Date(rt.clock.now().getTime() - days * 86_400_000);
    const [recent, attention, editing, totals, schedule, test, live] = await Promise.all([
      runSummaries(db, scope, 8),
      runSummaries(db, and(scope, inArray(run.status, ['failed', 'awaiting_confirmation']), gte(run.queuedAt, since)), 5),
      flowSummaries(db, and(eq(workflow.workspaceId, member.workspaceId), sql`${workflow.status} <> 'archived'`), 3),
      db
        .select({ flows: sql<number>`count(*)::int`, active: sql<number>`(count(*) filter (where ${workflow.status} = 'active'))::int` })
        .from(workflow)
        .where(and(eq(workflow.workspaceId, member.workspaceId), sql`${workflow.deletedAt} is null and ${workflow.status} <> 'archived'`)),
      db
        .select({ workflowId: workflow.id, name: workflow.name, nextRunAt: triggerBinding.nextRunAt, schedule: triggerBinding.schedule })
        .from(triggerBinding)
        .innerJoin(workflow, eq(workflow.id, triggerBinding.workflowId))
        .where(and(eq(triggerBinding.workspaceId, member.workspaceId), eq(triggerBinding.active, true), eq(triggerBinding.kind, 'schedule')))
        .orderBy(asc(triggerBinding.nextRunAt))
        .limit(1),
      modeMetrics(db, member.workspaceId, 'test', since),
      modeMetrics(db, member.workspaceId, 'live', since),
    ]);
    const next = schedule[0];
    const response: Dashboard = {
      flows: totals[0]!.flows,
      activeFlows: totals[0]!.active,
      recentRuns: recent.map((item) => item.summary),
      attention: attention.map((item) => item.summary),
      continueEditing: editing.map((item) => item.summary),
      nextSchedule:
        next?.nextRunAt && next.schedule
          ? { workflowId: next.workflowId, name: next.name, nextRunAt: next.nextRunAt.toISOString(), description: describeSchedule(next.schedule.cron) }
          : null,
      metrics: { days, test, live },
    };
    return response;
  });
}
