import { createId, membership, workspace } from '@flowforge/db';
import { createConnection } from '@flowforge/runtime';
import type { Services } from './context';

export const DEFAULT_SETTINGS = { maskedKeys: [] as string[], retentionDays: 30 };

export async function createWorkspace(services: Services, userId: string, name: string): Promise<string> {
  const id = createId('ws');
  await services.rt.db.transaction(async (tx) => {
    await tx.insert(workspace).values({ id, name, settings: DEFAULT_SETTINGS });
    await tx.insert(membership).values({ workspaceId: id, userId, role: 'owner', canPublish: true, canUseCredentials: true });
  });
  if (services.config.demo) await ensureDemoConnection(services, id, userId);
  return id;
}

export async function ensureDemoConnection(services: Services, workspaceId: string, userId: string): Promise<void> {
  try {
    await createConnection(services.rt, {
      workspaceId,
      userId,
      key: 'demo',
      name: 'Demonstração local',
      baseUrl: 'https://demo.local',
      supportsIdempotency: true,
      isDemo: true,
    });
  } catch (error) {
    if ((error as { code?: string }).code !== 'duplicate_key') throw error;
  }
}
