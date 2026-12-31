import { outboxEntry, run, runEvent, type Transaction } from '@flowforge/db';
import { eq, sql } from 'drizzle-orm';

export interface RunIdentity {
  id: string;
  workspaceId: string;
}

/** Appends to the run history. Sequence numbers make live updates resumable. */
export async function emit(
  tx: Transaction,
  identity: RunIdentity,
  now: Date,
  type: string,
  nodeId: string | null = null,
  data: Record<string, unknown> = {},
): Promise<void> {
  const [row] = await tx
    .update(run)
    .set({ seq: sql`${run.seq} + 1` })
    .where(eq(run.id, identity.id))
    .returning({ seq: run.seq });
  await tx
    .insert(runEvent)
    .values({ workspaceId: identity.workspaceId, runId: identity.id, seq: row!.seq, type, nodeId, data, createdAt: now });
}

/** Written in the same transaction as the state change that needs a worker. */
export async function enqueue(tx: Transaction, identity: RunIdentity, revision: number, now: Date): Promise<void> {
  await tx.insert(outboxEntry).values({ workspaceId: identity.workspaceId, runId: identity.id, revision, createdAt: now });
}
