import { auditEvent, createId, user, type Executor } from '@flowforge/db';
import { eq } from 'drizzle-orm';

export interface AuditInput {
  workspaceId: string;
  userId: string | null;
  action: string;
  targetType: 'workflow' | 'run' | 'connection' | 'member' | 'workspace';
  targetId: string;
  targetLabel?: string;
  version?: number;
  result?: string;
}

/** Who did what, to which object. Payloads are never stored here. */
export async function audit(db: Executor, now: Date, input: AuditInput): Promise<void> {
  const [actor] = input.userId ? await db.select({ name: user.name }).from(user).where(eq(user.id, input.userId)) : [];
  await db.insert(auditEvent).values({
    id: createId('aud'),
    workspaceId: input.workspaceId,
    actorId: input.userId,
    actorName: actor?.name ?? 'Sistema',
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    targetLabel: input.targetLabel ?? '',
    version: input.version ?? null,
    result: input.result ?? 'ok',
    createdAt: now,
  });
}
