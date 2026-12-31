import { createId, run, stepRun, timer, type Transaction } from '@flowforge/db';
import type { RunStatus } from '@flowforge/engine';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { emit } from './events';

type RunRow = typeof run.$inferSelect;

/** Closes a run: unvisited blocks become "ignored" and pending timers stop. */
export async function finishRun(
  tx: Transaction,
  current: RunRow,
  status: Extract<RunStatus, 'succeeded' | 'completed_with_handling' | 'failed' | 'cancelled'>,
  now: Date,
  error = current.error,
): Promise<void> {
  const steps = await tx.select({ nodeId: stepRun.nodeId }).from(stepRun).where(eq(stepRun.runId, current.id));
  const visited = new Set(steps.map((step) => step.nodeId));
  const skipped = current.snapshot.nodes.filter((node) => !visited.has(node.id));
  if (skipped.length) {
    await tx.insert(stepRun).values(
      skipped.map((node, index) => ({
        id: createId('stp'),
        workspaceId: current.workspaceId,
        runId: current.id,
        nodeId: node.id,
        nodeType: node.type,
        label: node.label,
        position: steps.length + index,
        status: 'skipped' as const,
      })),
    );
  }
  await tx
    .update(stepRun)
    .set({ status: 'cancelled', finishedAt: now })
    .where(and(eq(stepRun.runId, current.id), inArray(stepRun.status, ['pending', 'running', 'waiting', 'uncertain'])));
  await tx.update(timer).set({ status: 'cancelled' }).where(and(eq(timer.runId, current.id), eq(timer.status, 'pending')));
  await tx
    .update(run)
    .set({ status, finishedAt: now, currentNodeId: null, leaseOwner: null, leaseExpiresAt: null, error, revision: sql`${run.revision} + 1` })
    .where(eq(run.id, current.id));
  await emit(tx, current, now, 'run.finished', null, { status });
}
