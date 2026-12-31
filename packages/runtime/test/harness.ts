import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { callConnector, createVault, signWebhook } from '@flowforge/connectors';
import { connectDatabase, membership, migrateDatabase, outputRecord, run, stepAttempt, stepRun, user, workspace } from '@flowforge/db';
import { createDemoServer, loadKitScripts } from '@flowforge/demo';
import type { FlowDocument } from '@flowforge/engine';
import { and, asc, eq } from 'drizzle-orm';
import {
  advanceRun,
  createConnection,
  createRuntime,
  createWorkflow,
  publishWorkflow,
  reconcile,
  relayOutbox,
  startRun,
  tickTimers,
  type Runtime,
  type StartRunInput,
} from '../src';

export const DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://flowforge:flowforge@127.0.0.1:5432/flowforge_test';
const kit = (file: string) => fileURLToPath(new URL(`../../../exemplos/${file}`, import.meta.url));

export const loadModel = (slug: string): FlowDocument => JSON.parse(readFileSync(kit(`modelos/${slug}.json`), 'utf8')) as FlowDocument;
export const loadScenarios = () => JSON.parse(readFileSync(kit('cenarios.json'), 'utf8')).cenarios as KitScenario[];

export interface KitScenario {
  id: string;
  model: string;
  input: Record<string, unknown>;
  expect: { list: string; status: string; httpCalls: number; waitSeconds: number; fields: Record<string, unknown> };
}

export function createTestClock(start: string) {
  let current = new Date(start).getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
    set: (iso: string) => {
      current = new Date(iso).getTime();
    },
  };
}

export async function createHarness({ url = DATABASE_URL, migrations }: { url?: string; migrations?: string } = {}) {
  const handle = connectDatabase(url);
  await migrateDatabase(handle.db, migrations);
  await handle.db.execute(sql`truncate table "user", workspace, template, mail_message, heartbeat restart identity cascade`);

  const demo = createDemoServer(loadKitScripts(kit('cenarios.json')));
  await new Promise<void>((resolve) => demo.server.listen(0, '127.0.0.1', resolve));
  const address = demo.server.address();
  const demoUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const clock = createTestClock('2026-03-02T12:00:00.000Z');
  const vault = createVault(randomBytes(32).toString('base64'));
  const settings = { demoServiceUrl: demoUrl, allowlist: [] };
  const build = (instanceId: string, call = callConnector): Runtime =>
    createRuntime({ db: handle.db, clock, vault, connectors: settings, instanceId, jitterRatio: 0, call });
  const rt = build('worker-a');

  const userId = 'user_teste';
  const workspaceId = 'ws_teste';
  await handle.db.insert(user).values({ id: userId, name: 'Pessoa de teste', email: 'teste@flowforge.local' });
  await handle.db.insert(workspace).values({ id: workspaceId, name: 'Teste', settings: { maskedKeys: [], retentionDays: 30 } });
  await handle.db.insert(membership).values({ workspaceId, userId, role: 'owner', canPublish: true, canUseCredentials: true });
  const connection = await createConnection(rt, { workspaceId, key: 'demo', name: 'Demonstração local', baseUrl: 'https://demo.local', supportsIdempotency: true, isDemo: true });

  const scope = { workspaceId, userId };

  /** Plays the queue: moves timers and outbox until nothing else is due. */
  const drain = async (runtime: Runtime = rt) => {
    for (let round = 0; round < 50; round += 1) {
      await tickTimers(runtime);
      const jobs: string[] = [];
      await relayOutbox(runtime, async (_jobId, runId) => void jobs.push(runId));
      if (!jobs.length) return;
      for (const runId of jobs) await advanceRun(runtime, runId);
    }
    throw new Error('A fila não esvaziou.');
  };

  return {
    rt,
    build,
    clock,
    demo,
    db: handle.db,
    scope,
    connection,
    drain,
    async advance(ms: number, runtime: Runtime = rt) {
      clock.advance(ms);
      await drain(runtime);
    },
    async flow(document: FlowDocument) {
      return (await createWorkflow(rt, { ...scope, document })).id;
    },
    async publish(workflowId: string) {
      const result = await publishWorkflow(rt, { ...scope, workflowId });
      if (!result.ok) throw new Error(JSON.stringify(result.report.errors));
      return result;
    },
    async start(workflowId: string, options: Partial<StartRunInput> = {}) {
      const result = await startRun(rt, { ...scope, workflowId, target: 'draft', intentKey: randomUUID(), ...options });
      if (!result.ok) throw new Error(result.message);
      return result.runId;
    },
    async getRun(runId: string) {
      const [row] = await handle.db.select().from(run).where(eq(run.id, runId));
      return row!;
    },
    steps: (runId: string) => handle.db.select().from(stepRun).where(eq(stepRun.runId, runId)).orderBy(asc(stepRun.position)),
    attempts: (runId: string) => handle.db.select().from(stepAttempt).where(eq(stepAttempt.runId, runId)).orderBy(asc(stepAttempt.number)),
    records: (runId: string) => handle.db.select().from(outputRecord).where(and(eq(outputRecord.runId, runId))),
    allRecords: () => handle.db.select().from(outputRecord),
    signed(secret: string, eventId: string, body: string) {
      const timestamp = String(Math.floor(clock.now().getTime() / 1000));
      return {
        'x-flowforge-event-id': eventId,
        'x-flowforge-timestamp': timestamp,
        'x-flowforge-signature': signWebhook(secret, timestamp, eventId, body),
      };
    },
    reconcile: (runtime: Runtime = rt) => reconcile(runtime),
    async close() {
      demo.server.closeAllConnections();
      demo.server.close();
      await handle.close();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;
