import { randomUUID } from 'node:crypto';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import { heartbeat, mailMessage } from '@flowforge/db';
import { DEMO_SCENARIOS } from '@flowforge/demo';
import type { SystemStatus } from '@flowforge/engine';
import { DomainError, receiveWebhook } from '@flowforge/runtime';
import { fromNodeHeaders } from 'better-auth/node';
import { desc, eq, sql } from 'drizzle-orm';
import Fastify from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { createAccess, type Services } from './context';
import { flowRoutes } from './routes/flows';
import { CLIENT_IP_HEADER } from './auth';
import { libraryRoutes } from './routes/library';
import { runRoutes } from './routes/runs';
import { teamRoutes } from './routes/team';

const STALE_MS = 30_000;

export async function buildApp(services: Services, options: { logger?: boolean } = {}) {
  const { rt, config, auth } = services;
  const app = Fastify({
    logger: options.logger ? { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization'] } : false,
    genReqId: () => randomUUID(),
    requestIdHeader: 'x-correlation-id',
    bodyLimit: 512 * 1024,
    // Off unless configured: a client could otherwise choose its own address.
    trustProxy: config.trustedProxies ?? false,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, { max: 1200, timeWindow: '1 minute' });
  await app.register(swagger, {
    openapi: { info: { title: 'FlowForge API', version: '1.0.0' } },
    transform: jsonSchemaTransform,
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const correlationId = String(request.id);
    if (error instanceof DomainError) {
      return reply.status(error.status).send({ code: error.code, message: error.message, details: error.details, correlationId });
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((issue) => ({ path: issue.instancePath, message: issue.message }));
      return reply.status(400).send({ code: 'invalid_request', message: 'Alguns campos estão inválidos.', details, correlationId });
    }
    const status = error.statusCode ?? 500;
    if (status === 429) return reply.status(429).send({ code: 'rate_limited', message: 'Muitas requisições. Aguarde um momento.', correlationId });
    if (status < 500) return reply.status(status).send({ code: 'bad_request', message: error.message, correlationId });
    console.error(correlationId, error);
    return reply.status(500).send({ code: 'internal_error', message: 'Erro interno. Informe o código de correlação.', correlationId });
  });
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-correlation-id', String(request.id));
  });

  // Cookie sessions: state changes must come from the web application's origin.
  app.addHook('onRequest', async (request) => {
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (unsafe && request.url.startsWith('/v1/') && !request.url.startsWith('/v1/hooks/')) {
      if (request.headers.origin !== config.webUrl) {
        throw new DomainError('bad_origin', 'Origem não permitida.', 403);
      }
    }
  });

  const access = createAccess(services);

  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    schema: { hide: true },
    async handler(request, reply) {
      const headers = fromNodeHeaders(request.headers);
      // Login limits are counted per the address the server saw, never one the client sent.
      headers.set(CLIENT_IP_HEADER, request.ip);
      const response = await auth.handler(
        new Request(new URL(request.url, config.webUrl), {
          method: request.method,
          headers,
          ...(request.method === 'POST' && request.body ? { body: JSON.stringify(request.body) } : {}),
        }),
      );
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== 'set-cookie') reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });

  // Webhooks need the exact bytes that were signed.
  await app.register(async (hooks) => {
    hooks.removeAllContentTypeParsers();
    hooks.addContentTypeParser('*', { parseAs: 'string', bodyLimit: 128 * 1024 }, (_request, body, done) => done(null, body));
    hooks.post(
      '/v1/hooks/:publicId',
      { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } },
      async (request, reply) => {
        const { publicId } = request.params as { publicId: string };
        const response = await receiveWebhook(rt, {
          publicId,
          headers: request.headers,
          rawBody: typeof request.body === 'string' ? request.body : '',
        });
        return reply.status(response.status).send(response.body);
      },
    );
  });

  flowRoutes(app, services, access);
  runRoutes(app, services, access);
  libraryRoutes(app, services, access);
  teamRoutes(app, services, access);

  app.get('/v1/health', async () => ({ status: 'ok', demo: config.demo }));

  app.get('/v1/system', async (request) => {
    await access.member(request);
    let database = true;
    await rt.db.execute(sql`select 1`).catch(() => (database = false));
    const beats = database ? await rt.db.select().from(heartbeat) : [];
    const now = rt.clock.now().getTime();
    const status: SystemStatus = {
      database,
      queue: await services.queueCounts(),
      components: ['worker', 'scheduler'].map((name) => {
        const found = beats.find((item) => item.component === name);
        return { name, seenAt: found?.seenAt.toISOString() ?? null, healthy: Boolean(found) && now - found!.seenAt.getTime() < STALE_MS };
      }),
    };
    return status;
  });

  app.get('/v1/openapi.json', async () => app.swagger());

  if (config.demo) {
    app.get('/v1/demo', async (request) => {
      await access.actor(request);
      return { scenarios: DEMO_SCENARIOS.map(({ id, label }) => ({ id, label })) };
    });
    // Local mailbox used instead of real e-mail in development.
    app.get('/v1/dev/mailbox', async (request) => {
      const who = await access.actor(request);
      const rows = await rt.db.select().from(mailMessage).where(eq(mailMessage.recipient, who.email)).orderBy(desc(mailMessage.createdAt)).limit(20);
      return { items: rows };
    });
  }

  return app;
}
