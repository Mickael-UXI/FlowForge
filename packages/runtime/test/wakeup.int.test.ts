/** The worker is told about new work as soon as it is committed, instead of waiting for its next poll. */
import { listenForOutbox } from '@flowforge/db';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, DATABASE_URL, loadModel, type Harness } from './harness';

let h: Harness;
let signals = 0;
let stop: () => Promise<void>;

beforeEach(async () => {
  h = await createHarness();
  signals = 0;
  stop = await listenForOutbox(DATABASE_URL, () => {
    signals += 1;
  });
});
afterEach(async () => {
  await stop();
  await h.close();
});

const startOne = async () =>
  h.start(await h.flow(loadModel('triagem-pedidos')), { input: { pedidoId: 'P-1042', totalCentavos: 49999, canal: 'loja' } });

const listeners = async () => {
  const result = await h.db.execute<{ total: number }>(
    sql`select count(*)::int as total from pg_stat_activity where datname = current_database() and application_name = 'flowforge-wakeup'`,
  );
  return result.rows[0]!.total;
};

describe('wake-up on accepted work', () => {
  it('signals the listener once the run is committed', async () => {
    await startOne();
    await expect.poll(() => signals, { timeout: 1_000, interval: 5 }).toBeGreaterThan(0);
  });

  it('says nothing about work that was rolled back', async () => {
    const runId = await startOne();
    await expect.poll(() => signals, { timeout: 1_000, interval: 5 }).toBeGreaterThan(0);
    const before = signals;
    await expect(
      h.db.transaction(async (tx) => {
        await tx.execute(sql`insert into outbox_entry (workspace_id, run_id, revision, created_at) values ('ws_teste', ${runId}, 0, now())`);
        throw new Error('desistir');
      }),
    ).rejects.toThrow('desistir');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(signals).toBe(before);
  });

  it('listens again after the database drops its connection', async () => {
    await h.db.execute(
      sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and application_name = 'flowforge-wakeup'`,
    );
    await expect.poll(listeners, { timeout: 5_000, interval: 50 }).toBe(1);
    const before = signals;
    await startOne();
    await expect.poll(() => signals, { timeout: 1_000, interval: 5 }).toBeGreaterThan(before);
  });
});
