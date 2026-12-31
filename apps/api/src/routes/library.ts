import { connection, template, workspace } from '@flowforge/db';
import { callConnector, connectorSettingsFromEnv, previewRequest, type ConnectorCall } from '@flowforge/connectors';
import { evaluateNode, nodeSchema, type JsonObject, type TemplateView } from '@flowforge/engine';
import {
  audit,
  createConnection,
  DomainError,
  listConnections,
  notFound,
  resolveConnection,
  revokeConnection,
  rotateSecret,
} from '@flowforge/runtime';
import { and, asc, eq, ilike, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Access, Services } from '../context';

const workspaceQuery = z.object({ workspace: z.string().optional() });
const keyParams = z.object({ key: z.string() });
const secret = z.string().min(1).max(4000);

const toTemplate = (row: typeof template.$inferSelect): TemplateView => ({
  slug: row.slug,
  name: row.name,
  description: row.description,
  category: row.category,
  requirements: row.requirements,
  expected: row.expected,
  sampleInput: row.sampleInput,
  document: row.document,
});

export function libraryRoutes(app: FastifyInstance, services: Services, access: Access) {
  const { rt } = services;
  const db = rt.db;
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    '/v1/templates',
    {
      schema: {
        querystring: workspaceQuery.extend({
          search: z.string().max(100).optional(),
          category: z.string().max(40).optional(),
          cursor: z.coerce.number().int().min(0).default(0),
          limit: z.coerce.number().int().min(1).max(50).default(24),
        }),
      },
    },
    async (request) => {
      await access.actor(request);
      const { search, category, cursor: offset, limit } = request.query;
      const term = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
      const rows = await db
        .select()
        .from(template)
        .where(
          and(
            term ? or(ilike(template.name, term), ilike(template.description, term)) : undefined,
            category ? eq(template.category, category) : undefined,
          ),
        )
        .orderBy(asc(template.position))
        .offset(offset)
        .limit(limit + 1);
      const categories = await db.selectDistinct({ category: template.category }).from(template);
      return {
        items: rows.slice(0, limit).map(toTemplate),
        nextCursor: rows.length > limit ? String(offset + limit) : null,
        categories: categories.map((row) => row.category).sort(),
      };
    },
  );

  routes.get('/v1/templates/:slug', { schema: { params: z.object({ slug: z.string() }) } }, async (request) => {
    await access.actor(request);
    const [row] = await db.select().from(template).where(eq(template.slug, request.params.slug));
    if (!row) throw notFound('Modelo');
    return toTemplate(row);
  });

  routes.get('/v1/connections', async (request) => {
    const member = await access.member(request);
    return { items: await listConnections(rt, member.workspaceId) };
  });

  routes.post(
    '/v1/connections',
    {
      schema: {
        body: z.object({
          key: z.string().max(40),
          name: z.string().trim().min(1).max(80),
          baseUrl: z.string().max(300),
          authType: z.enum(['none', 'header', 'bearer']).default('none'),
          headerName: z.string().regex(/^[A-Za-z0-9-]{1,64}$/).optional(),
          secret: secret.optional(),
          publicHeaders: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), z.string().max(300).regex(/^[^\r\n]*$/)).default({}),
          supportsIdempotency: z.boolean().default(false),
        }),
      },
    },
    async (request, reply) => {
      const member = await access.member(request, 'manage_connections');
      // Demo connections are only created by the local setup.
      const created = await createConnection(rt, { ...request.body, workspaceId: member.workspaceId, userId: member.userId, isDemo: false });
      return reply.status(201).send(created);
    },
  );

  routes.post('/v1/connections/:key/rotate', { schema: { params: keyParams, body: z.object({ secret }) } }, async (request) => {
    const member = await access.member(request, 'manage_connections');
    return rotateSecret(rt, { ...member, key: request.params.key, secret: request.body.secret });
  });

  routes.post('/v1/connections/:key/revoke', { schema: { params: keyParams } }, async (request) => {
    const member = await access.member(request, 'manage_connections');
    return revokeConnection(rt, { ...member, key: request.params.key });
  });

  const connectionRow = async (workspaceId: string, key: string) => {
    const [row] = await db
      .select()
      .from(connection)
      .where(and(eq(connection.workspaceId, workspaceId), eq(connection.key, key)));
    if (!row) throw notFound('Conexão');
    return row;
  };

  // A confirmed read, never a write, to check that a connection answers.
  routes.post(
    '/v1/connections/:key/test',
    { schema: { params: keyParams, body: z.object({ path: z.string().startsWith('/').max(300), confirm: z.literal(true) }) } },
    async (request) => {
      const member = await access.member(request, 'test');
      const row = await connectionRow(member.workspaceId, request.params.key);
      if (!row.isDemo && row.authType !== 'none') access.require(member, 'use_credentials');
      const resolved = await resolveConnection(rt, member.workspaceId, { connectionId: row.id, secretId: row.currentSecretId }, row.key);
      if (!resolved.ok) throw new DomainError('connection_unavailable', resolved.message, 409);
      const call: ConnectorCall = {
        connection: resolved.connection,
        secret: resolved.secret,
        request: { method: 'GET', path: request.body.path, query: {}, headers: {}, timeoutMs: 10_000 },
        idempotencyKey: `test:${row.id}`,
        demo: { scenario: 'estavel', runKey: `teste:${member.userId}` },
      };
      const result = await rt.limiter.run(member.workspaceId, row.id, () => callConnector(call, rt.connectors)).catch((error: Error) => {
        throw new DomainError('connection_refused', error.message, 422);
      });
      await db.update(connection).set({ lastTestedAt: rt.clock.now() }).where(eq(connection.id, row.id));
      await audit(db, rt.clock.now(), { ...member, action: 'connection.tested', targetType: 'connection', targetId: row.id, targetLabel: row.name });
      return result.transport === 'response'
        ? { reached: true, status: result.status, durationMs: result.durationMs }
        : { reached: false, message: result.message, durationMs: result.durationMs };
    },
  );

  // What an HTTP block would send, with the credential hidden.
  routes.post(
    '/v1/connections/preview',
    { schema: { body: z.object({ node: nodeSchema, sample: z.record(z.string(), z.unknown()).default({}) }) } },
    async (request) => {
      const member = await access.member(request);
      const outcome = evaluateNode(request.body.node, request.body.sample as JsonObject);
      if (outcome.kind !== 'http') {
        throw new DomainError('invalid_block', outcome.kind === 'fail' ? outcome.message : 'Este bloco não chama uma API.', 422);
      }
      const row = await connectionRow(member.workspaceId, outcome.request.connectionKey);
      const [space] = await db.select().from(workspace).where(eq(workspace.id, member.workspaceId));
      const preview = previewRequest(
        { connection: row, secret: null, request: outcome.request, idempotencyKey: '(gerada por execução)' },
        connectorSettingsFromEnv(),
      );
      return { ...preview, missing: outcome.detail.missing, workspace: space!.name };
    },
  );
}
