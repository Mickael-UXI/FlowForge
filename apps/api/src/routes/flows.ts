import { randomUUID } from 'node:crypto';
import { draft, outputRecord, run, template, triggerBinding, user, workflow, workflowVersion } from '@flowforge/db';
import {
  behaviourChecksum,
  cloneDocument,
  describeSchedule,
  documentSchema,
  exportDocument,
  nextOccurrences,
  parseImport,
  isValidTimezone,
  type FlowDetail,
  type FlowDocument,
  type PublishResponse,
  type TriggerInfo,
} from '@flowforge/engine';
import {
  audit,
  connectionKeys,
  createWorkflow,
  DomainError,
  findWorkflow,
  notFound,
  openWebhookSecret,
  publishWorkflow,
  receiveWebhook,
  restoreVersion,
  rotateWebhookSecret,
  saveDraft,
  setFlowState,
  startRun,
  validateForPublish,
} from '@flowforge/runtime';
import { signWebhook } from '@flowforge/connectors';
import { and, count, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Access, MemberContext, Services } from '../context';
import { decodeCursor, encodeCursor } from '../cursor';
import { flowSummaries } from '../queries';
import { workspaceConnections } from '../queries';
import type { FastifyInstance } from 'fastify';

const params = z.object({ id: z.string() });
const nameSchema = z.string().trim().min(1).max(120);

export function emptyDocument(name: string): FlowDocument {
  return { format: 'flowforge', schemaVersion: 1, id: 'novo', name, summary: '', category: 'Geral', locale: 'pt-BR', nodes: [], edges: [] };
}

export function flowRoutes(app: FastifyInstance, services: Services, access: Access) {
  const { rt, config } = services;
  const db = rt.db;
  const routes = app.withTypeProvider<ZodTypeProvider>();

  /** Real calls with stored credentials need an explicit permission. */
  const requireCredentialUse = async (member: MemberContext, document: FlowDocument) => {
    const keys = connectionKeys(document);
    if (!keys.length) return;
    const rows = await workspaceConnections(db, member.workspaceId);
    if (rows.some((row) => keys.includes(row.key) && !row.isDemo && row.authType !== 'none')) {
      access.require(member, 'use_credentials');
    }
  };
  const requireOperate = (member: MemberContext) => {
    if (!member.grants.canPublish) access.require(member, 'operate');
  };

  const triggerInfo = async (workflowId: string): Promise<TriggerInfo | null> => {
    const [binding] = await db.select().from(triggerBinding).where(eq(triggerBinding.workflowId, workflowId));
    if (!binding) return null;
    const schedule = binding.schedule;
    return {
      kind: binding.kind,
      active: binding.active,
      webhookUrl: binding.publicId ? `${config.webUrl}/v1/hooks/${binding.publicId}` : null,
      schedule: schedule ? { ...schedule, description: describeSchedule(schedule.cron) } : null,
      nextRunAt: binding.active ? (binding.nextRunAt?.toISOString() ?? null) : null,
    };
  };

  const detail = async (workspaceId: string, id: string): Promise<FlowDetail> => {
    const flow = await findWorkflow(db, workspaceId, id);
    const [summary] = await flowSummaries(db, eq(workflow.id, flow.id), 1);
    const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
    const [active] = flow.activeVersionId ? await db.select().from(workflowVersion).where(eq(workflowVersion.id, flow.activeVersionId)) : [];
    return {
      ...summary!.summary,
      draft: { revision: current!.revision, document: current!.document, updatedAt: current!.updatedAt.toISOString() },
      trigger: await triggerInfo(flow.id),
      unpublishedChanges: Boolean(active) && behaviourChecksum(current!.document) !== active!.checksum,
    };
  };

  routes.get(
    '/v1/workflows',
    {
      schema: {
        querystring: z.object({
          search: z.string().max(100).optional(),
          status: z.enum(['draft', 'active', 'paused', 'archived']).optional(),
          trigger: z.enum(['manual', 'webhook', 'schedule']).optional(),
          folder: z.string().max(60).optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(30),
          workspace: z.string().optional(),
        }),
      },
    },
    async (request) => {
      const member = await access.member(request);
      const { search, status, trigger, folder, limit } = request.query;
      const cursor = decodeCursor(request.query.cursor);
      const where = and(
        eq(workflow.workspaceId, member.workspaceId),
        search ? ilike(workflow.name, `%${search.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
        // Archived flows only appear when asked for.
        status ? eq(workflow.status, status) : sql`${workflow.status} <> 'archived'`,
        trigger ? eq(workflow.triggerKind, trigger) : undefined,
        folder ? eq(workflow.folder, folder) : undefined,
        cursor ? or(lt(workflow.updatedAt, cursor.at), and(eq(workflow.updatedAt, cursor.at), lt(workflow.id, cursor.id))) : undefined,
      );
      const rows = await flowSummaries(db, where, limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const folders = await db
        .selectDistinct({ folder: workflow.folder })
        .from(workflow)
        .where(and(eq(workflow.workspaceId, member.workspaceId), sql`${workflow.folder} <> ''`));
      return {
        items: page.map((item) => item.summary),
        nextCursor: rows.length > limit && last ? encodeCursor(last.updatedAt, last.summary.id) : null,
        folders: folders.map((item) => item.folder).sort(),
      };
    },
  );

  routes.post(
    '/v1/workflows',
    { schema: { body: z.object({ name: nameSchema.optional(), templateSlug: z.string().optional(), document: documentSchema.optional() }) } },
    async (request, reply) => {
      const member = await access.member(request, 'edit');
      const { name, templateSlug, document } = request.body;
      let source = document ?? emptyDocument(name ?? 'Fluxo sem nome');
      if (templateSlug) {
        const [found] = await db.select().from(template).where(eq(template.slug, templateSlug));
        if (!found) throw notFound('Modelo');
        source = cloneDocument(found.document);
      }
      const created = await createWorkflow(rt, { ...member, document: { ...source, name: name ?? source.name }, templateSlug });
      return reply.status(201).send(await detail(member.workspaceId, created.id));
    },
  );

  routes.post('/v1/workflows/import', { schema: { body: z.object({ document: z.unknown() }) } }, async (request, reply) => {
    const member = await access.member(request, 'edit');
    const parsed = parseImport(request.body.document);
    if (!parsed.ok) throw new DomainError('invalid_document', parsed.error);
    // Imported flows are always drafts; they never activate by themselves.
    const created = await createWorkflow(rt, { ...member, document: parsed.document });
    return reply.status(201).send(await detail(member.workspaceId, created.id));
  });

  routes.get('/v1/workflows/:id', { schema: { params } }, async (request) => {
    const member = await access.member(request);
    return detail(member.workspaceId, request.params.id);
  });

  routes.put(
    '/v1/workflows/:id/draft',
    { schema: { params, body: z.object({ baseRevision: z.number().int().min(1), document: documentSchema }) } },
    async (request) => {
      const member = await access.member(request, 'edit');
      const saved = await saveDraft(rt, { ...member, workflowId: request.params.id, ...request.body });
      if (!saved.ok) {
        throw new DomainError('revision_conflict', 'Este fluxo foi alterado em outro lugar.', 409, {
          revision: saved.revision,
          document: saved.document,
        });
      }
      return { revision: saved.revision };
    },
  );

  routes.patch(
    '/v1/workflows/:id',
    { schema: { params, body: z.object({ name: nameSchema.optional(), folder: z.string().trim().max(60).optional() }) } },
    async (request) => {
      const member = await access.member(request, 'edit');
      const flow = await findWorkflow(db, member.workspaceId, request.params.id);
      if (request.body.folder !== undefined) {
        await db.update(workflow).set({ folder: request.body.folder }).where(eq(workflow.id, flow.id));
      }
      if (request.body.name) {
        const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
        await saveDraft(rt, { ...member, workflowId: flow.id, baseRevision: current!.revision, document: { ...current!.document, name: request.body.name } });
      }
      return detail(member.workspaceId, flow.id);
    },
  );

  routes.post('/v1/workflows/:id/duplicate', { schema: { params } }, async (request, reply) => {
    const member = await access.member(request, 'edit');
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
    const copy = cloneDocument(current!.document);
    const created = await createWorkflow(rt, { ...member, document: { ...copy, name: `${copy.name} (cópia)`.slice(0, 120) }, folder: flow.folder });
    return reply.status(201).send(await detail(member.workspaceId, created.id));
  });

  routes.get('/v1/workflows/:id/impact', { schema: { params } }, async (request) => {
    const member = await access.member(request);
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const [versions] = await db.select({ value: count() }).from(workflowVersion).where(eq(workflowVersion.workflowId, flow.id));
    const [runs] = await db.select({ value: count() }).from(run).where(eq(run.workflowId, flow.id));
    const [records] = await db.select({ value: count() }).from(outputRecord).where(eq(outputRecord.workflowId, flow.id));
    return { name: flow.name, active: flow.status === 'active', versions: versions!.value, runs: runs!.value, records: records!.value };
  });

  routes.delete('/v1/workflows/:id', { schema: { params, body: z.object({ confirmName: z.string() }) } }, async (request, reply) => {
    const member = await access.member(request, 'edit');
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    if (request.body.confirmName !== flow.name) throw new DomainError('confirmation_mismatch', 'Digite o nome do fluxo exatamente como aparece.');
    if (flow.status === 'active') throw new DomainError('flow_active', 'Desative o fluxo antes de excluir.', 409);
    await db.transaction(async (tx) => {
      // Cascades to draft, versions, triggers, runs and their records; the audit trail stays.
      await tx.delete(workflow).where(eq(workflow.id, flow.id));
      await audit(tx, rt.clock.now(), { ...member, action: 'workflow.deleted', targetType: 'workflow', targetId: flow.id, targetLabel: flow.name });
    });
    return reply.status(204).send();
  });

  for (const action of ['pause', 'resume', 'deactivate', 'archive', 'unarchive'] as const) {
    routes.post(`/v1/workflows/:id/${action}`, { schema: { params } }, async (request) => {
      const member = await access.member(request, action === 'archive' || action === 'unarchive' ? 'edit' : 'view');
      if (action !== 'archive' && action !== 'unarchive') requireOperate(member);
      await setFlowState(rt, { ...member, workflowId: (request.params as { id: string }).id, action });
      return detail(member.workspaceId, (request.params as { id: string }).id);
    });
  }

  routes.post('/v1/workflows/:id/validate', { schema: { params, body: z.object({ document: documentSchema.optional() }) } }, async (request) => {
    const member = await access.member(request);
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
    const document = request.body.document ?? current!.document;
    return { ...(await validateForPublish(db, member.workspaceId, document)), checksum: behaviourChecksum(document) };
  });

  routes.post('/v1/workflows/:id/publish', { schema: { params, body: z.object({ expectedRevision: z.number().int().optional() }) } }, async (request) => {
    const member = await access.member(request, 'publish');
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
    await requireCredentialUse(member, current!.document);
    const result = await publishWorkflow(rt, { ...member, workflowId: flow.id, ...request.body });
    if (!result.ok) throw new DomainError('invalid_flow', 'O fluxo ainda tem erros e não foi publicado.', 422, result.report);
    const response: PublishResponse = {
      number: result.number,
      ...(result.webhook ? { webhook: { ...result.webhook, url: `${config.webUrl}/v1/hooks/${result.webhook.publicId}` } } : {}),
    };
    return response;
  });

  routes.get('/v1/workflows/:id/versions', { schema: { params } }, async (request) => {
    const member = await access.member(request);
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const rows = await db
      .select({ version: workflowVersion, author: user.name })
      .from(workflowVersion)
      .leftJoin(user, eq(user.id, workflowVersion.publishedBy))
      .where(eq(workflowVersion.workflowId, flow.id))
      .orderBy(desc(workflowVersion.number));
    return {
      items: rows.map(({ version, author }) => ({
        number: version.number,
        publishedAt: version.publishedAt.toISOString(),
        publishedBy: author,
        active: version.id === flow.activeVersionId,
        blocks: version.document.nodes.length,
      })),
    };
  });

  const versionParams = z.object({ id: z.string(), number: z.coerce.number().int().min(1) });

  routes.get('/v1/workflows/:id/versions/:number', { schema: { params: versionParams } }, async (request) => {
    const member = await access.member(request);
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const [version] = await db
      .select()
      .from(workflowVersion)
      .where(and(eq(workflowVersion.workflowId, flow.id), eq(workflowVersion.number, request.params.number)));
    if (!version) throw notFound('Versão');
    return { number: version.number, document: version.document, publishedAt: version.publishedAt.toISOString() };
  });

  routes.post('/v1/workflows/:id/versions/:number/restore', { schema: { params: versionParams } }, async (request) => {
    const member = await access.member(request, 'edit');
    await restoreVersion(rt, { ...member, workflowId: request.params.id, number: request.params.number });
    return detail(member.workspaceId, request.params.id);
  });

  routes.get('/v1/workflows/:id/export', { schema: { params } }, async (request, reply) => {
    const member = await access.member(request);
    const flow = await findWorkflow(db, member.workspaceId, request.params.id);
    const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
    await audit(db, rt.clock.now(), { ...member, action: 'workflow.exported', targetType: 'workflow', targetId: flow.id, targetLabel: flow.name });
    const file = flow.name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'fluxo';
    reply.header('content-disposition', `attachment; filename="${file}.flowforge.json"`);
    return exportDocument({ ...current!.document, id: 'exportado' });
  });

  routes.post('/v1/workflows/:id/webhook/rotate', { schema: { params } }, async (request) => {
    const member = await access.member(request, 'publish');
    const info = await rotateWebhookSecret(rt, { ...member, workflowId: request.params.id });
    return { ...info, url: `${config.webUrl}/v1/hooks/${info.publicId}` };
  });

  routes.post(
    '/v1/workflows/:id/runs',
    {
      schema: {
        params,
        body: z.object({
          target: z.enum(['draft', 'published']).default('draft'),
          input: z.record(z.string(), z.unknown()).optional(),
          intentKey: z.string().min(8).max(100),
          demoScenario: z.string().max(60).optional(),
        }),
      },
    },
    async (request, reply) => {
      const member = await access.member(request);
      if (request.body.target === 'draft') access.require(member, 'test');
      else requireOperate(member);
      const flow = await findWorkflow(db, member.workspaceId, request.params.id);
      const [current] = await db.select().from(draft).where(eq(draft.workflowId, flow.id));
      await requireCredentialUse(member, current!.document);
      const result = await startRun(rt, {
        ...member,
        workflowId: flow.id,
        target: request.body.target,
        input: request.body.input,
        intentKey: request.body.intentKey,
        demoScenario: config.demo ? request.body.demoScenario : undefined,
      });
      if (!result.ok) throw new DomainError('invalid_flow', result.message, 422, result.report);
      return reply.status(202).send({ runId: result.runId, duplicate: result.duplicate });
    },
  );

  routes.post(
    '/v1/schedule/preview',
    { schema: { body: z.object({ cron: z.string().max(100), timezone: z.string().max(60) }) } },
    async (request) => {
      await access.member(request);
      const { cron, timezone } = request.body;
      if (!isValidTimezone(timezone)) throw new DomainError('invalid_timezone', 'Fuso horário desconhecido.');
      try {
        const next = nextOccurrences(cron, timezone, rt.clock.now(), 5);
        return { description: describeSchedule(cron), next: next.map((date) => date.toISOString()) };
      } catch (error) {
        throw new DomainError('invalid_cron', (error as Error).message);
      }
    },
  );

  if (!config.demo) return;

  // Local emitter: signs like an external system and goes through verification.
  routes.post(
    '/v1/workflows/:id/emit-test-event',
    { schema: { params, body: z.object({ payload: z.record(z.string(), z.unknown()), eventId: z.string().max(100).optional() }) } },
    async (request, reply) => {
      const member = await access.member(request, 'publish');
      const flow = await findWorkflow(db, member.workspaceId, request.params.id);
      const [binding] = await db.select().from(triggerBinding).where(eq(triggerBinding.workflowId, flow.id));
      if (!binding?.publicId) throw new DomainError('not_published', 'Publique o fluxo com gatilho de evento primeiro.', 409);
      const rawBody = JSON.stringify(request.body.payload);
      const eventId = request.body.eventId || `demo-${randomUUID()}`;
      const timestamp = String(Math.floor(rt.clock.now().getTime() / 1000));
      const response = await receiveWebhook(rt, {
        publicId: binding.publicId,
        rawBody,
        headers: {
          'x-flowforge-event-id': eventId,
          'x-flowforge-timestamp': timestamp,
          'x-flowforge-signature': signWebhook(openWebhookSecret(rt, binding), timestamp, eventId, rawBody),
        },
      });
      return reply.status(response.status).send({ ...response.body, eventId });
    },
  );
}
