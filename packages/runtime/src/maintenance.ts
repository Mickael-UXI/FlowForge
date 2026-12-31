import { heartbeat, run, runEvent, stepRun, effect, workspace } from '@flowforge/db';
import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Runtime } from './context';

const DAY_MS = 86_400_000;

/** Removes old payloads and keeps the summarised history readable. */
export async function applyRetention(rt: Runtime): Promise<number> {
  let removed = 0;
  for (const space of await rt.db.select().from(workspace)) {
    const cutoff = new Date(rt.clock.now().getTime() - space.settings.retentionDays * DAY_MS);
    removed += await rt.db.transaction(async (tx) => {
      const old = await tx
        .select({ id: run.id })
        .from(run)
        .where(and(eq(run.workspaceId, space.id), isNull(run.payloadRemovedAt), lt(run.finishedAt, cutoff)))
        .limit(500);
      const ids = old.map((row) => row.id);
      if (!ids.length) return 0;
      await tx.update(run).set({ data: null, input: null, payloadRemovedAt: rt.clock.now() }).where(inArray(run.id, ids));
      await tx.update(stepRun).set({ input: null, output: null, detail: null }).where(inArray(stepRun.runId, ids));
      await tx.update(effect).set({ response: sql`null` }).where(inArray(effect.runId, ids));
      await tx.update(runEvent).set({ data: {} }).where(and(inArray(runEvent.runId, ids), sql`${runEvent.type} <> 'run.finished'`));
      return ids.length;
    });
  }
  return removed;
}

export async function beat(rt: Runtime, component: string, details: Record<string, unknown> = {}): Promise<void> {
  const values = { component, instanceId: rt.instanceId, details, seenAt: rt.clock.now() };
  await rt.db.insert(heartbeat).values(values).onConflictDoUpdate({ target: heartbeat.component, set: values });
}
