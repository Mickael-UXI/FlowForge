import { outboxEntry, run, timer } from '@flowforge/db';
import { isTerminal } from '@flowforge/engine';
import { and, asc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Runtime } from './context';
import { emit, enqueue } from './events';

const BATCH = 100;

/** Due waits and retries go back to the queue. No worker sleeps on them. */
export async function tickTimers(rt: Runtime): Promise<number> {
  return rt.db.transaction(async (tx) => {
    const now = rt.clock.now();
    const due = await tx
      .select()
      .from(timer)
      .where(and(eq(timer.status, 'pending'), lte(timer.dueAt, now)))
      .orderBy(asc(timer.dueAt))
      .limit(BATCH)
      .for('update', { skipLocked: true });
    for (const item of due) {
      const [current] = await tx.select().from(run).where(eq(run.id, item.runId)).for('update');
      const waiting = current!.status === 'waiting' || current!.status === 'retry_scheduled';
      if (waiting) {
        await tx.update(run).set({ status: 'queued' }).where(eq(run.id, item.runId));
        await emit(tx, current!, now, 'run.resumed', item.nodeId);
        await enqueue(tx, current!, current!.revision, now);
      }
      await tx
        .update(timer)
        .set({ status: isTerminal(current!.status) ? 'cancelled' : 'fired' })
        .where(eq(timer.id, item.id));
    }
    return due.length;
  });
}

/**
 * Hands persisted intents to the queue. If publishing fails the transaction
 * rolls back and they are sent again; the job id keeps that harmless.
 */
export async function relayOutbox(rt: Runtime, publish: (jobId: string, runId: string, workspaceId: string) => Promise<void>): Promise<number> {
  return rt.db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outboxEntry)
      .where(isNull(outboxEntry.publishedAt))
      .orderBy(asc(outboxEntry.id))
      .limit(BATCH)
      .for('update', { skipLocked: true });
    for (const row of rows) {
      await publish(`ob-${row.id}`, row.runId, row.workspaceId);
      await tx.update(outboxEntry).set({ publishedAt: rt.clock.now() }).where(eq(outboxEntry.id, row.id));
    }
    return rows.length;
  });
}

/** Queues again the runs whose job or worker disappeared. */
export async function reconcile(rt: Runtime, staleMs = 30_000): Promise<number> {
  return rt.db.transaction(async (tx) => {
    const now = rt.clock.now();
    const cutoff = new Date(now.getTime() - staleMs);
    const lost = await tx
      .select()
      .from(run)
      .where(
        and(
          sql`${run.status} in ('queued', 'running', 'cancel_requested')`,
          or(isNull(run.leaseExpiresAt), lt(run.leaseExpiresAt, now)),
          lt(run.queuedAt, cutoff),
          sql`not exists (select 1 from ${outboxEntry} where ${outboxEntry.runId} = ${run.id} and (${outboxEntry.publishedAt} is null or ${outboxEntry.publishedAt} > ${cutoff.toISOString()}::timestamptz))`,
        ),
      )
      .limit(BATCH)
      .for('update', { skipLocked: true });
    for (const item of lost) await enqueue(tx, item, item.revision, now);
    return lost.length;
  });
}
