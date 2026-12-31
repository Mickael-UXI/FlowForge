import { randomBytes, randomUUID } from 'node:crypto';
import { signWebhook, createVault } from '@flowforge/connectors';
import { connectDatabase, mailMessage, migrateDatabase } from '@flowforge/db';
import { createDemoServer } from '@flowforge/demo';
import { advanceRun, applyRetention, createRuntime, relayOutbox, tickTimers } from '@flowforge/runtime';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createAuth } from '../src/auth';
import type { ApiConfig } from '../src/config';
import { createMailer } from '../src/mail';
import { syncTemplates } from '../src/templates-data';

const ORIGIN = 'http://localhost:3000';
const config: ApiConfig = {
  webUrl: ORIGIN,
  port: 0,
  host: '127.0.0.1',
  authSecret: randomBytes(32).toString('base64'),
  demo: true,
  production: false,
  smtpUrl: undefined,
  smtpFrom: 'test@localhost',
  authRateLimit: false,
};

const handle = connectDatabase(process.env.TEST_DATABASE_URL || 'postgres://flowforge:flowforge@127.0.0.1:5432/flowforge_test');
const demo = createDemoServer();
let app: FastifyInstance;
let rt: ReturnType<typeof createRuntime>;

beforeAll(async () => {
  await migrateDatabase(handle.db);
  await new Promise<void>((resolve) => demo.server.listen(0, '127.0.0.1', resolve));
  const address = demo.server.address();
  rt = createRuntime({
    db: handle.db,
    vault: createVault(randomBytes(32).toString('base64')),
    connectors: { demoServiceUrl: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`, allowlist: [] },
    instanceId: 'api-test',
    jitterRatio: 0,
  });
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table "user", workspace, template, mail_message, heartbeat restart identity cascade`);
  await syncTemplates(handle.db);
  const sendMail = createMailer(handle.db, { ...config, demo: false });
  await app?.close();
  app = await buildApp({ rt, config, sendMail, auth: createAuth(handle.db, config, sendMail), queueCounts: async () => null });
});

afterAll(async () => {
  await app.close();
  demo.server.closeAllConnections();
  demo.server.close();
  await handle.close();
});

async function drain() {
  for (let round = 0; round < 20; round += 1) {
    await tickTimers(rt);
    const jobs: string[] = [];
    await relayOutbox(rt, async (_id, runId) => void jobs.push(runId));
    if (!jobs.length) return;
    for (const runId of jobs) await advanceRun(rt, runId);
  }
}

interface Options {
  body?: unknown;
  headers?: Record<string, string>;
}

async function signUp(email: string, name = 'Ana Teste') {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: { origin: ORIGIN },
    payload: { email, password: 'senha-de-teste-123', name },
  });
  expect(response.statusCode).toBe(200);
  const cookie = response.cookies.map((item) => `${item.name}=${item.value}`).join('; ');
  let workspaceId = '';
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, options: Options = {}) => {
    const result = await app.inject({
      method,
      url,
      headers: { cookie, origin: ORIGIN, 'x-workspace-id': workspaceId, ...options.headers },
      ...(options.body === undefined ? {} : { payload: options.body as object }),
    });
    const isJson = String(result.headers['content-type']).includes('json');
    return { status: result.statusCode, body: isJson ? result.json() : null, raw: result.body };
  };
  const me = await call('GET', '/v1/me');
  workspaceId = me.body.workspaces[0].id;
  return { call, me: me.body, workspaceId, cookie, use: (id: string) => (workspaceId = id) };
}

type Client = Awaited<ReturnType<typeof signUp>>;

async function fromTemplate(client: Client, slug = 'triagem-pedidos') {
  const created = await client.call('POST', '/v1/workflows', { body: { templateSlug: slug } });
  expect(created.status).toBe(201);
  return created.body;
}

describe('account and isolation', () => {
  it('creates a private workspace with the demo connection (T01)', async () => {
    const ana = await signUp('ana@exemplo.test');
    expect(ana.me.workspaces).toMatchObject([{ role: 'owner', canPublish: true }]);
    const connections = await ana.call('GET', '/v1/connections');
    expect(connections.body.items).toMatchObject([{ key: 'demo', isDemo: true, status: 'ready' }]);
  });

  it('refuses requests without a session or from another origin', async () => {
    const anonymous = await app.inject({ method: 'GET', url: '/v1/workflows' });
    expect(anonymous.statusCode).toBe(401);
    const ana = await signUp('ana@exemplo.test');
    const foreign = await ana.call('POST', '/v1/workflows', { body: {}, headers: { origin: 'https://outro.example' } });
    expect(foreign).toMatchObject({ status: 403, body: { code: 'bad_origin' } });
  });

  it('keeps data inside its workspace and enforces roles (T18)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const beto = await signUp('beto@exemplo.test', 'Beto');
    const flow = await fromTemplate(ana);

    expect((await beto.call('GET', `/v1/workflows/${flow.id}`)).status).toBe(404);
    expect((await beto.call('GET', '/v1/workflows', { headers: { 'x-workspace-id': ana.workspaceId } })).status).toBe(403);

    const invite = await ana.call('POST', '/v1/invitations', { body: { email: 'beto@exemplo.test', role: 'viewer' } });
    const token = new URL(invite.body.localLink).searchParams.get('token');
    expect((await beto.call('POST', '/v1/invitations/accept', { body: { token } })).status).toBe(200);
    beto.use(ana.workspaceId);
    expect((await beto.call('GET', `/v1/workflows/${flow.id}`)).status).toBe(200);
    expect((await beto.call('POST', `/v1/workflows/${flow.id}/publish`, { body: {} })).status).toBe(403);
    expect((await beto.call('PUT', `/v1/workflows/${flow.id}/draft`, { body: { baseRevision: 1, document: flow.draft.document } })).status).toBe(403);

    const me = (await beto.call('GET', '/v1/me')).body;
    await ana.call('DELETE', `/v1/members/${me.user.id}`);
    expect((await beto.call('GET', `/v1/workflows/${flow.id}`)).status).toBe(403);
  });
});

describe('flows', () => {
  it('reports a conflict instead of losing work (T20)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana);
    const first = { ...flow.draft.document, name: 'Primeira aba' };
    const second = { ...flow.draft.document, name: 'Segunda aba' };
    expect((await ana.call('PUT', `/v1/workflows/${flow.id}/draft`, { body: { baseRevision: 1, document: first } })).body).toEqual({ revision: 2 });
    const conflict = await ana.call('PUT', `/v1/workflows/${flow.id}/draft`, { body: { baseRevision: 1, document: second } });
    expect(conflict).toMatchObject({ status: 409, body: { code: 'revision_conflict', details: { revision: 2, document: { name: 'Primeira aba' } } } });
  });

  it('explains each publishing error and keeps the draft editable (T03)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana);
    const document = structuredClone(flow.draft.document);
    const byLabel = (label: string) => document.nodes.find((node: { label: string }) => node.label === label).id;
    document.edges.push({ id: 'volta', source: byLabel('Registrar pedido normal'), sourcePort: 'out', target: byLabel('Total de R$ 500 ou mais?'), targetPort: 'in' });
    document.nodes.push({ id: 'solto', type: 'action.record', label: 'Solto', position: { x: 0, y: 0 }, config: { list: 'x' } });
    expect((await ana.call('PUT', `/v1/workflows/${flow.id}/draft`, { body: { baseRevision: 1, document } })).status).toBe(200);
    const validation = await ana.call('POST', `/v1/workflows/${flow.id}/validate`, { body: {} });
    expect(validation.body.errors.map((issue: { code: string }) => issue.code)).toEqual(expect.arrayContaining(['cycle', 'unreachable']));
    const publish = await ana.call('POST', `/v1/workflows/${flow.id}/publish`, { body: {} });
    expect(publish).toMatchObject({ status: 422, body: { code: 'invalid_flow' } });
    expect((await ana.call('GET', `/v1/workflows/${flow.id}`)).body.status).toBe('draft');
  });

  it('copies templates and exports without private data (T04)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const first = await fromTemplate(ana);
    const second = await fromTemplate(ana);
    const ids = (flow: { draft: { document: { nodes: { id: string }[] } } }) => flow.draft.document.nodes.map((node) => node.id);
    expect(ids(first).filter((id) => ids(second).includes(id))).toEqual([]);
    const template = (await ana.call('GET', '/v1/templates/triagem-pedidos')).body;
    expect(template.document.id).toBe('triagem-pedidos');

    const exported = await ana.call('GET', `/v1/workflows/${first.id}/export`);
    expect(exported.raw).not.toContain('sample');
    expect(exported.raw).not.toContain(ana.workspaceId);
    expect(exported.raw).not.toContain(first.id);
    const imported = await ana.call('POST', '/v1/workflows/import', { body: { document: exported.body } });
    expect(imported).toMatchObject({ status: 201, body: { status: 'draft', activeVersion: null } });
    const rejected = await ana.call('POST', '/v1/workflows/import', { body: { document: { ...exported.body, schemaVersion: 9 } } });
    expect(rejected.status).toBe(400);
  });

  it('publishes versions and accepts signed events over HTTP (T08)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana);
    const published = await ana.call('POST', `/v1/workflows/${flow.id}/publish`, { body: {} });
    expect(published.body).toMatchObject({ number: 1 });
    const { url, secret } = published.body.webhook;
    const body = '{"pedidoId":"P-1042","totalCentavos":50000,"canal":"loja"}';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const send = (signature: string) =>
      app.inject({
        method: 'POST',
        url: new URL(url).pathname,
        headers: {
          'content-type': 'application/json',
          'x-flowforge-event-id': 'evt-http-1',
          'x-flowforge-timestamp': timestamp,
          'x-flowforge-signature': signature,
        },
        payload: body,
      });
    expect((await send('v1=00')).statusCode).toBe(401);
    const good = signWebhook(secret, timestamp, 'evt-http-1', body);
    const first = await send(good);
    expect(first.statusCode).toBe(202);
    expect((await send(good)).json()).toMatchObject({ duplicate: true, runId: first.json().runId });
    expect((await ana.call('GET', '/v1/runs')).body.items).toHaveLength(1);
    expect((await ana.call('GET', `/v1/runs/${first.json().runId}`)).body).toMatchObject({ eventId: 'evt-http-1' });
    const again = await ana.call('GET', `/v1/workflows/${flow.id}`);
    expect(JSON.stringify(again.body)).not.toContain(secret);
  });
});

describe('credentials (T19)', () => {
  it('never returns a stored secret and keeps revocation', async () => {
    const ana = await signUp('ana@exemplo.test');
    const value = 'tok-sintetico-9f8e7d';
    const created = await ana.call('POST', '/v1/connections', {
      body: { key: 'erp', name: 'ERP', baseUrl: 'https://api.exemplo.com', authType: 'bearer', secret: value },
    });
    expect(created).toMatchObject({ status: 201, body: { status: 'ready' } });
    await ana.call('POST', '/v1/connections/erp/rotate', { body: { secret: `${value}-novo` } });
    const listed = await ana.call('GET', '/v1/connections');
    const audit = await ana.call('GET', '/v1/audit');
    expect(`${listed.raw}${audit.raw}${created.raw}`).not.toContain(value);
    expect((await ana.call('POST', '/v1/connections/erp/revoke')).body.status).toBe('revoked');
    const internal = await ana.call('POST', '/v1/connections', { body: { key: 'interno', name: 'x', baseUrl: 'https://169.254.169.254' } });
    expect(internal).toMatchObject({ status: 400, body: { code: 'invalid_base_url' } });
  });
});

describe('history (T17)', () => {
  it('streams ordered events and resumes from a cursor', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana, 'suporte');
    const started = await ana.call('POST', `/v1/workflows/${flow.id}/runs`, { body: { intentKey: randomUUID() } });
    expect(started.status).toBe(202);
    await drain();
    const runId = started.body.runId;
    const stream = await ana.call('GET', `/v1/runs/${runId}/stream?workspace=${ana.workspaceId}`);
    const seqs = [...stream.raw.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));
    expect(stream.raw).toContain('event: end');
    const resumed = await ana.call('GET', `/v1/runs/${runId}/stream?workspace=${ana.workspaceId}`, {
      headers: { 'last-event-id': String(seqs.at(-3)) },
    });
    expect([...resumed.raw.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]))).toEqual(seqs.slice(-2));
    const detail = (await ana.call('GET', `/v1/runs/${runId}`)).body;
    expect(detail).toMatchObject({ status: 'succeeded', records: [{ list: 'plantao', mode: 'test' }] });
  });

  it('compares two runs and points at the first different decision (T09)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana, 'suporte');
    const run = async (prioridade: string) => {
      const response = await ana.call('POST', `/v1/workflows/${flow.id}/runs`, {
        body: { intentKey: randomUUID(), input: { assunto: 'x', prioridade } },
      });
      await drain();
      return response.body.runId as string;
    };
    const [left, right] = [await run('urgente'), await run('normal')];
    const compared = await ana.call('GET', `/v1/compare?left=${left}&right=${right}`);
    expect(compared.body.comparison.divergence).toMatchObject({ reason: 'decision', left: { port: 'true' }, right: { port: 'false' } });
  });
});

describe('pagination over identical times (R13)', () => {
  it('neither skips nor repeats runs, records or audit entries', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana, 'suporte');
    for (let i = 0; i < 7; i += 1) {
      await ana.call('POST', `/v1/workflows/${flow.id}/runs`, { body: { intentKey: randomUUID() } });
    }
    await drain();
    await handle.db.execute(sql`update run set queued_at = '2026-01-01T00:00:00.000Z'`);
    await handle.db.execute(sql`update output_record set created_at = '2026-01-01T00:00:00.000Z'`);
    await handle.db.execute(sql`update audit_event set created_at = '2026-01-01T00:00:00.000Z'`);

    const walk = async (path: string) => {
      const ids: string[] = [];
      let cursor = '';
      do {
        const page = (await ana.call('GET', `${path}?limit=3${cursor ? `&cursor=${cursor}` : ''}`)).body;
        ids.push(...(page.items as { id: string }[]).map((item) => item.id));
        cursor = page.nextCursor ?? '';
      } while (cursor);
      return ids;
    };
    const stored = async (table: string) => {
      const result = await handle.db.execute<{ total: number }>(sql`select count(*)::int as total from ${sql.identifier(table)}`);
      return result.rows[0]!.total;
    };
    for (const [path, table] of [['/v1/runs', 'run'], ['/v1/records', 'output_record'], ['/v1/audit', 'audit_event']] as const) {
      const ids = await walk(path);
      expect([path, ids.length, new Set(ids).size]).toEqual([path, await stored(table), ids.length]);
      expect(ids.length).toBeGreaterThan(3);
    }
  });
});

describe('live updates after retention and revocation', () => {
  const seqsOf = (raw: string) => [...raw.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));

  it('resumes without a gap after payloads were removed, and says they were (R12)', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana, 'suporte');
    const started = await ana.call('POST', `/v1/workflows/${flow.id}/runs`, { body: { intentKey: randomUUID() } });
    await drain();
    const runId = started.body.runId;
    const before = seqsOf((await ana.call('GET', `/v1/runs/${runId}/stream?workspace=${ana.workspaceId}`)).raw);

    await handle.db.execute(sql`update run set finished_at = now() - interval '400 days'`);
    expect(await applyRetention(rt)).toBe(1);

    const resumed = await ana.call('GET', `/v1/runs/${runId}/stream?workspace=${ana.workspaceId}`, { headers: { 'last-event-id': '2' } });
    expect(seqsOf(resumed.raw)).toEqual(before.slice(2));
    expect((await ana.call('GET', `/v1/runs/${runId}`)).body).toMatchObject({ payloadRemoved: true, input: null });
  });

  it('closes an open stream when the session ends', async () => {
    const ana = await signUp('ana@exemplo.test');
    const flow = await fromTemplate(ana, 'lembrete');
    const started = await ana.call('POST', `/v1/workflows/${flow.id}/runs`, { body: { intentKey: randomUUID() } });
    await drain();

    const open = ana.call('GET', `/v1/runs/${started.body.runId}/stream?workspace=${ana.workspaceId}`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await ana.call('POST', '/api/auth/sign-out', { body: {} })).status).toBe(200);
    expect((await open).raw).toContain('event: denied');
  });
});

describe('two teams, side by side', () => {
  it('shows nothing of one team to the other, and no secret to anyone', async () => {
    const ana = await signUp('ana@exemplo.test');
    const beto = await signUp('beto@exemplo.test', 'Beto');
    const marker = 'marcador-secreto-ficticio-4f1c';
    await ana.call('POST', '/v1/connections', {
      body: { key: 'erp', name: 'ERP da Ana', baseUrl: 'https://api.exemplo.com', authType: 'bearer', secret: marker },
    });
    const flow = await fromTemplate(ana, 'suporte');
    const runId = (await ana.call('POST', `/v1/workflows/${flow.id}/runs`, { body: { intentKey: randomUUID() } })).body.runId;
    await drain();

    const reads = [
      `/v1/workflows/${flow.id}`,
      `/v1/workflows/${flow.id}/export`,
      `/v1/workflows/${flow.id}/versions`,
      `/v1/runs/${runId}`,
      `/v1/runs/${runId}/events`,
      `/v1/runs/${runId}/stream`,
      `/v1/compare?left=${runId}&right=${runId}`,
    ];
    for (const url of reads) expect([url, (await beto.call('GET', url)).status]).toEqual([url, 404]);
    expect((await beto.call('POST', `/v1/runs/${runId}/cancel`)).status).toBe(404);
    for (const url of ['/v1/runs', '/v1/records', '/v1/audit', '/v1/connections', '/v1/workflows']) {
      const own = await beto.call('GET', url);
      expect([url, own.status]).toEqual([url, 200]);
      expect(own.raw).not.toContain(flow.id);
      expect(own.raw).not.toContain('ERP da Ana');
      const borrowed = await beto.call('GET', url, { headers: { 'x-workspace-id': ana.workspaceId } });
      expect([url, borrowed.status]).toEqual([url, 403]);
    }

    const outputs = await Promise.all(
      [...reads.slice(0, 6), '/v1/connections', '/v1/audit', '/v1/records'].map((url) =>
        ana.call('GET', url.endsWith('/stream') ? `${url}?workspace=${ana.workspaceId}` : url),
      ),
    );
    expect(outputs.map((output) => output.status)).toEqual(outputs.map(() => 200));
    expect(outputs.map((output) => output.raw).join('')).not.toContain(marker);
  });
});

describe('account recovery', () => {
  it('lets a recovery link work once and ends the sessions that were open', async () => {
    const ana = await signUp('ana@exemplo.test');
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers: { origin: ORIGIN }, payload });
    expect((await post('/api/auth/request-password-reset', { email: 'ana@exemplo.test', redirectTo: '/reset-password' })).statusCode).toBe(200);
    const [mail] = await handle.db.select().from(mailMessage);
    const token = /reset-password\/([^?\s]+)/.exec(mail!.body)![1]!;

    expect((await post('/api/auth/reset-password', { token, newPassword: 'outra-senha-de-teste' })).statusCode).toBe(200);
    expect((await post('/api/auth/reset-password', { token, newPassword: 'mais-uma-tentativa' })).statusCode).toBe(400);
    expect((await ana.call('GET', '/v1/me')).status).toBe(401);
    expect((await post('/api/auth/sign-in/email', { email: 'ana@exemplo.test', password: 'outra-senha-de-teste' })).statusCode).toBe(200);
  });
});

describe('webhook size limit', () => {
  it('refuses an oversized body before doing anything with it', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/hooks/qualquer',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ texto: 'x'.repeat(200 * 1024) }),
    });
    expect(response.statusCode).toBe(413);
  });
});

describe('template library', () => {
  it('copies each of the eight models into an inactive draft that never changes the original', async () => {
    const ana = await signUp('ana@exemplo.test');
    const listed = (await ana.call('GET', '/v1/templates?limit=50')).body.items as { slug: string; name: string; category: string }[];
    expect(listed).toHaveLength(8);
    for (const { slug } of listed) {
      const before = (await ana.call('GET', `/v1/templates/${slug}`)).body.document;
      const copy = await fromTemplate(ana, slug);
      expect(copy).toMatchObject({ status: 'draft', activeVersion: null });
      const changed = { ...copy.draft.document, name: `${copy.draft.document.name} (ajustado)` };
      expect((await ana.call('PUT', `/v1/workflows/${copy.id}/draft`, { body: { baseRevision: 1, document: changed } })).status).toBe(200);
      expect((await ana.call('GET', `/v1/templates/${slug}`)).body.document).toEqual(before);
    }
    const [first] = listed;
    const found = (await ana.call('GET', `/v1/templates?search=${encodeURIComponent(first!.name)}`)).body.items;
    expect(found.map((item: { slug: string }) => item.slug)).toContain(first!.slug);
    const sameCategory = (await ana.call('GET', `/v1/templates?category=${encodeURIComponent(first!.category)}`)).body.items;
    expect(sameCategory.every((item: { category: string }) => item.category === first!.category)).toBe(true);
    expect((await ana.call('GET', '/v1/templates?search=nada-com-este-nome')).body.items).toEqual([]);
  });

  it('continues the list from the cursor it returned', async () => {
    const ana = await signUp('ana@example.com');
    const first = (await ana.call('GET', '/v1/templates?limit=3')).body;
    const next = (await ana.call('GET', `/v1/templates?limit=3&cursor=${first.nextCursor}`)).body;
    const slugs = (page: { items: { slug: string }[] }) => page.items.map((item) => item.slug);
    expect(slugs(next)).toHaveLength(3);
    expect(slugs(next).filter((slug) => slugs(first).includes(slug))).toEqual([]);
  });
});

describe('contract', () => {
  it('publishes an OpenAPI description', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/openapi.json' });
    const paths = Object.keys(response.json().paths);
    expect(paths).toEqual(expect.arrayContaining(['/v1/workflows', '/v1/workflows/{id}/draft', '/v1/runs/{id}', '/v1/templates', '/v1/connections', '/v1/hooks/{publicId}']));
  });
});
