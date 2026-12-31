import { createId, run, scheduleOccurrence, triggerBinding, workflow, workflowVersion, type Transaction } from '@flowforge/db';
import { nextOccurrences, occurrencesBetween } from '@flowforge/engine';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { Runtime } from './context';
import { insertRun, scheduleInput } from './runs';

/** A firing later than this counts as missed (the scheduler was down). */
export const MISSED_GRACE_MS = 60_000;
/** Older missed times kept for the history; the rest are not materialised. */
const RECORDED_OCCURRENCES = 5;

async function processOneDue(rt: Runtime, tx: Transaction): Promise<{ fired: number; skipped: number } | null> {
  const now = rt.clock.now();
  const [binding] = await tx
    .select()
    .from(triggerBinding)
    .where(and(eq(triggerBinding.kind, 'schedule'), eq(triggerBinding.active, true), lte(triggerBinding.nextRunAt, now)))
    .orderBy(asc(triggerBinding.nextRunAt))
    .limit(1)
    .for('update', { skipLocked: true });
  if (!binding) return null;

  const [flow] = await tx.select().from(workflow).where(eq(workflow.id, binding.workflowId));
  const result = { fired: 0, skipped: 0 };
  // Checked again here: the flow may have changed since the time was computed.
  if (!flow || flow.deletedAt || flow.status !== 'active' || !flow.activeVersionId || !binding.schedule) {
    await tx.update(triggerBinding).set({ active: false, updatedAt: now }).where(eq(triggerBinding.id, binding.id));
    return result;
  }
  const { cron, timezone, missed, overlap } = binding.schedule;
  const cursor = binding.cursorAt ?? new Date(binding.nextRunAt!.getTime() - 1);
  const { latest } = occurrencesBetween(cron, timezone, cursor, now, RECORDED_OCCURRENCES);
  const nominal = latest.at(-1);

  const record = async (at: Date, status: 'fired' | 'skipped_missed' | 'skipped_overlap') => {
    const rows = await tx
      .insert(scheduleOccurrence)
      .values({ id: createId('occ'), workspaceId: binding.workspaceId, bindingId: binding.id, nominalAt: at, status, createdAt: now })
      .onConflictDoNothing({ target: [scheduleOccurrence.bindingId, scheduleOccurrence.nominalAt] })
      .returning({ id: scheduleOccurrence.id });
    return rows[0]?.id;
  };

  if (nominal) {
    for (const earlier of latest.slice(0, -1)) {
      if (await record(earlier, 'skipped_missed')) result.skipped += 1;
    }
    let status: 'fired' | 'skipped_missed' | 'skipped_overlap' = 'fired';
    if (now.getTime() - nominal.getTime() > MISSED_GRACE_MS && missed === 'skip') status = 'skipped_missed';
    else if (overlap === 'skip') {
      const [active] = await tx
        .select({ id: run.id })
        .from(run)
        .where(
          and(
            eq(run.workflowId, flow.id),
            eq(run.triggerKind, 'schedule'),
            sql`${run.status} not in ('succeeded', 'completed_with_handling', 'failed', 'cancelled')`,
          ),
        )
        .limit(1);
      if (active) status = 'skipped_overlap';
    }
    const occurrenceId = await record(nominal, status);
    if (occurrenceId && status === 'fired') {
      const [version] = await tx.select().from(workflowVersion).where(eq(workflowVersion.id, flow.activeVersionId));
      const created = await insertRun(rt, tx, {
        workspaceId: binding.workspaceId,
        workflowId: flow.id,
        versionId: version!.id,
        versionNumber: version!.number,
        snapshot: version!.document,
        mode: 'live',
        triggerKind: 'schedule',
        input: scheduleInput(nominal, timezone),
        intentKey: `schedule:${binding.id}:${nominal.toISOString()}`,
      });
      await tx.update(scheduleOccurrence).set({ runId: created.runId }).where(eq(scheduleOccurrence.id, occurrenceId));
      result.fired += 1;
    } else if (occurrenceId) {
      result.skipped += 1;
    }
  }

  const next = nextOccurrences(cron, timezone, now, 1)[0] ?? null;
  await tx.update(triggerBinding).set({ cursorAt: now, nextRunAt: next, updatedAt: now }).where(eq(triggerBinding.id, binding.id));
  return result;
}

/** Safe to run in several processes: row locks plus a unique occurrence. */
export async function schedulerTick(rt: Runtime): Promise<{ fired: number; skipped: number }> {
  const total = { fired: 0, skipped: 0 };
  for (let index = 0; index < 200; index += 1) {
    const result = await rt.db.transaction((tx) => processOneDue(rt, tx));
    if (!result) break;
    total.fired += result.fired;
    total.skipped += result.skipped;
  }
  return total;
}
