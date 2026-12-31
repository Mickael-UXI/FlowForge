/** Upgrading a database that already holds data keeps its versions and runs readable (R16). */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDatabase, migrateDatabase, run, workflowVersion } from '@flowforge/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, DATABASE_URL, loadModel, type Harness } from './harness';

const NAME = 'flowforge_upgrade_test';
const url = Object.assign(new URL(DATABASE_URL), { pathname: `/${NAME}` }).toString();
const admin = connectDatabase(DATABASE_URL, 1);
/** The schema as the first release created it: only the first migration. */
const previous = mkdtempSync(join(tmpdir(), 'flowforge-previous-schema-'));
let h: Harness;

const wakeTriggers = async () => {
  const result = await h.db.execute<{ total: number }>(sql`select count(*)::int as total from pg_trigger where tgname = 'outbox_entry_wakeup'`);
  return result.rows[0]!.total;
};

beforeAll(async () => {
  cpSync(fileURLToPath(new URL('../../db/migrations', import.meta.url)), previous, { recursive: true });
  const journalPath = join(previous, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));

  await admin.db.execute(sql.raw(`drop database if exists ${NAME} with (force)`));
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  h = await createHarness({ url, migrations: previous });
});

afterAll(async () => {
  await h?.close();
  await admin.db.execute(sql.raw(`drop database if exists ${NAME} with (force)`));
  await admin.close();
  rmSync(previous, { recursive: true, force: true });
});

describe('schema upgrade (R16)', () => {
  it('leaves existing versions, runs and records as they were and keeps running them', async () => {
    expect(await wakeTriggers()).toBe(0);
    const input = { pedidoId: 'P-1042', totalCentavos: 49999, canal: 'loja' };
    const workflowId = await h.flow(loadModel('triagem-pedidos'));
    await h.publish(workflowId);
    const runId = await h.start(workflowId, { target: 'published', input });
    await h.drain();

    const snapshot = async () => ({
      versions: await h.db.select().from(workflowVersion).where(eq(workflowVersion.workflowId, workflowId)),
      runs: await h.db.select().from(run).where(eq(run.id, runId)),
      steps: await h.steps(runId),
      records: await h.records(runId),
    });
    const before = await snapshot();
    expect(before.runs[0]).toMatchObject({ status: 'succeeded' });
    expect(before.records).toHaveLength(1);

    await migrateDatabase(h.db);

    expect(await wakeTriggers()).toBe(1);
    expect(await snapshot()).toEqual(before);
    const next = await h.start(workflowId, { target: 'published', input: { ...input, pedidoId: 'P-1043' } });
    await h.drain();
    expect(await h.getRun(next)).toMatchObject({ status: 'succeeded', versionNumber: 1 });
  });
});
