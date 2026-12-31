import { randomBytes } from 'node:crypto';
import { connection, createId, draft, triggerBinding, workflow, workflowVersion, type Executor, type ScheduleConfig } from '@flowforge/db';
import {
  behaviourChecksum,
  nextOccurrences,
  validateFlow,
  type FlowDocument,
  type Issue,
  type ValidationReport,
} from '@flowforge/engine';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { audit } from './audit';
import { connectionKeys } from './connections';
import type { Runtime } from './context';
import { DomainError, notFound } from './errors';
import { findWorkflow } from './runs';

interface Scope {
  workspaceId: string;
  userId: string;
}

interface FlowScope extends Scope {
  workflowId: string;
}

export function triggerKindOf(document: FlowDocument): 'manual' | 'webhook' | 'schedule' | '' {
  const trigger = document.nodes.find((node) => node.type.startsWith('trigger.'));
  return trigger ? (trigger.type.slice('trigger.'.length) as 'manual' | 'webhook' | 'schedule') : '';
}

const metadata = (document: FlowDocument) => ({
  name: document.name,
  summary: document.summary,
  category: document.category,
  triggerKind: triggerKindOf(document),
});

export async function createWorkflow(
  rt: Runtime,
  input: Scope & { document: FlowDocument; templateSlug?: string; folder?: string },
): Promise<{ id: string; revision: number }> {
  const id = createId('wf');
  const document: FlowDocument = { ...input.document, id };
  const now = rt.clock.now();
  await rt.db.transaction(async (tx) => {
    await tx.insert(workflow).values({
      id,
      workspaceId: input.workspaceId,
      ...metadata(document),
      folder: input.folder ?? '',
      templateSlug: input.templateSlug ?? null,
      createdBy: input.userId,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(draft).values({ workflowId: id, workspaceId: input.workspaceId, document, updatedBy: input.userId, updatedAt: now });
    await audit(tx, now, { ...input, action: 'workflow.created', targetType: 'workflow', targetId: id, targetLabel: document.name });
  });
  return { id, revision: 1 };
}

export type SaveResult = { ok: true; revision: number } | { ok: false; revision: number; document: FlowDocument };

/** Optimistic concurrency: a stale revision never overwrites newer work. */
export async function saveDraft(rt: Runtime, input: FlowScope & { document: FlowDocument; baseRevision: number }): Promise<SaveResult> {
  const flow = await findWorkflow(rt.db, input.workspaceId, input.workflowId);
  return rt.db.transaction(async (tx): Promise<SaveResult> => {
    const [current] = await tx.select().from(draft).where(eq(draft.workflowId, flow.id)).for('update');
    if (current!.revision !== input.baseRevision) return { ok: false, revision: current!.revision, document: current!.document };
    const revision = current!.revision + 1;
    const document = { ...input.document, id: flow.id };
    const now = rt.clock.now();
    await tx.update(draft).set({ revision, document, updatedBy: input.userId, updatedAt: now }).where(eq(draft.workflowId, flow.id));
    await tx.update(workflow).set({ ...metadata(document), updatedAt: now }).where(eq(workflow.id, flow.id));
    return { ok: true, revision };
  });
}

/** Engine rules plus what only the workspace knows: its connections. */
export async function validateForPublish(db: Executor, workspaceId: string, document: FlowDocument): Promise<ValidationReport> {
  const report = validateFlow(document);
  const keys = connectionKeys(document);
  if (!keys.length) return report;
  const rows = await db
    .select({ key: connection.key, status: connection.status, name: connection.name })
    .from(connection)
    .where(and(eq(connection.workspaceId, workspaceId), inArray(connection.key, keys)));
  const extra: Issue[] = [];
  for (const node of document.nodes) {
    if (node.type !== 'action.http' || typeof node.config.connectionKey !== 'string') continue;
    const found = rows.find((row) => row.key === node.config.connectionKey);
    if (found?.status === 'ready') continue;
    const reason = !found
      ? `a conexão "${node.config.connectionKey}" não existe neste workspace`
      : found.status === 'pending'
        ? `a conexão "${found.name}" está com a configuração pendente`
        : `a credencial de "${found.name}" foi revogada`;
    extra.push({ code: 'connection_unavailable', severity: 'error', nodeId: node.id, field: 'connectionKey', message: `${node.label}: ${reason}.` });
  }
  return { errors: [...report.errors, ...extra], warnings: report.warnings };
}

export interface WebhookInfo {
  publicId: string;
  /** Returned only when it has just been created or rotated. */
  secret?: string;
}

export type PublishResult =
  | { ok: true; versionId: string; number: number; webhook?: WebhookInfo }
  | { ok: false; report: ValidationReport };

const newSecret = () => `ffwh_${randomBytes(24).toString('base64url')}`;
const webhookContext = (workspaceId: string, bindingId: string) => `${workspaceId}:webhook:${bindingId}`;

const scheduleOf = (document: FlowDocument): ScheduleConfig => {
  const config = document.nodes.find((node) => node.type === 'trigger.schedule')!.config as unknown as ScheduleConfig;
  return { cron: config.cron, timezone: config.timezone, missed: config.missed, overlap: config.overlap };
};

const nextRun = (schedule: ScheduleConfig, after: Date) => nextOccurrences(schedule.cron, schedule.timezone, after, 1)[0] ?? null;

export async function publishWorkflow(rt: Runtime, input: FlowScope & { expectedRevision?: number }): Promise<PublishResult> {
  const flow = await findWorkflow(rt.db, input.workspaceId, input.workflowId);
  if (flow.status === 'archived') throw new DomainError('archived', 'Restaure o fluxo antes de publicar.', 409);

  return rt.db.transaction(async (tx): Promise<PublishResult> => {
    const [current] = await tx.select().from(draft).where(eq(draft.workflowId, flow.id)).for('update');
    if (input.expectedRevision !== undefined && current!.revision !== input.expectedRevision) {
      throw new DomainError('revision_conflict', 'O rascunho mudou depois que você o abriu.', 409);
    }
    const document = current!.document;
    const report = await validateForPublish(tx, input.workspaceId, document);
    if (report.errors.length) return { ok: false, report };

    const [last] = await tx
      .select({ number: workflowVersion.number })
      .from(workflowVersion)
      .where(eq(workflowVersion.workflowId, flow.id))
      .orderBy(desc(workflowVersion.number))
      .limit(1);
    const number = (last?.number ?? 0) + 1;
    const versionId = createId('ver');
    const now = rt.clock.now();
    await tx.insert(workflowVersion).values({
      id: versionId,
      workflowId: flow.id,
      workspaceId: input.workspaceId,
      number,
      document,
      checksum: behaviourChecksum(document),
      publishedBy: input.userId,
      publishedAt: now,
    });
    await tx
      .update(workflow)
      .set({ ...metadata(document), status: 'active', activeVersionId: versionId, updatedAt: now })
      .where(eq(workflow.id, flow.id));

    const kind = triggerKindOf(document);
    const [binding] = await tx.select().from(triggerBinding).where(eq(triggerBinding.workflowId, flow.id));
    let webhook: WebhookInfo | undefined;

    if (kind === 'webhook' || kind === 'schedule') {
      const id = binding?.id ?? createId('trg');
      const values: Partial<typeof triggerBinding.$inferInsert> = { kind, active: true, updatedAt: now };
      if (kind === 'webhook') {
        const publicId = binding?.publicId ?? randomBytes(18).toString('base64url');
        webhook = { publicId };
        values.publicId = publicId;
        values.schedule = null;
        values.nextRunAt = null;
        if (!binding?.secretCiphertext) {
          webhook.secret = newSecret();
          const sealed = rt.vault.seal(webhook.secret, webhookContext(input.workspaceId, id));
          values.secretCiphertext = JSON.stringify(sealed);
        }
      } else {
        const schedule = scheduleOf(document);
        Object.assign(values, { schedule, cursorAt: now, nextRunAt: nextRun(schedule, now) });
      }
      if (binding) await tx.update(triggerBinding).set(values).where(eq(triggerBinding.id, id));
      else {
        await tx.insert(triggerBinding).values({ ...values, id, workflowId: flow.id, workspaceId: input.workspaceId, kind, createdAt: now });
      }
    } else if (binding) {
      await tx.update(triggerBinding).set({ active: false, updatedAt: now }).where(eq(triggerBinding.id, binding.id));
    }

    await audit(tx, now, { ...input, action: 'workflow.published', targetType: 'workflow', targetId: flow.id, targetLabel: document.name, version: number });
    return { ok: true, versionId, number, ...(webhook ? { webhook } : {}) };
  });
}

export function openWebhookSecret(rt: Runtime, binding: typeof triggerBinding.$inferSelect): string {
  const sealed = JSON.parse(binding.secretCiphertext!) as { ciphertext: string; keyId: string };
  return rt.vault.open(sealed, webhookContext(binding.workspaceId, binding.id));
}

export async function rotateWebhookSecret(rt: Runtime, input: FlowScope): Promise<WebhookInfo> {
  const flow = await findWorkflow(rt.db, input.workspaceId, input.workflowId);
  const [binding] = await rt.db.select().from(triggerBinding).where(eq(triggerBinding.workflowId, flow.id));
  if (!binding?.publicId) throw notFound('Webhook');
  const secret = newSecret();
  await rt.db
    .update(triggerBinding)
    .set({ secretCiphertext: JSON.stringify(rt.vault.seal(secret, webhookContext(input.workspaceId, binding.id))), updatedAt: rt.clock.now() })
    .where(eq(triggerBinding.id, binding.id));
  await audit(rt.db, rt.clock.now(), { ...input, action: 'workflow.webhook_secret_rotated', targetType: 'workflow', targetId: flow.id, targetLabel: flow.name });
  return { publicId: binding.publicId, secret };
}

export type FlowAction = 'pause' | 'resume' | 'deactivate' | 'archive' | 'unarchive';

export async function setFlowState(rt: Runtime, input: FlowScope & { action: FlowAction }): Promise<void> {
  const flow = await findWorkflow(rt.db, input.workspaceId, input.workflowId);
  const allowed: Record<FlowAction, boolean> = {
    pause: flow.status === 'active',
    resume: flow.status === 'paused' && Boolean(flow.activeVersionId),
    deactivate: flow.status === 'active' || flow.status === 'paused',
    archive: flow.status !== 'archived',
    unarchive: flow.status === 'archived',
  };
  if (!allowed[input.action]) throw new DomainError('invalid_state', 'Essa ação não vale para o estado atual do fluxo.', 409);

  const now = rt.clock.now();
  await rt.db.transaction(async (tx) => {
    const [binding] = await tx.select().from(triggerBinding).where(eq(triggerBinding.workflowId, flow.id)).for('update');
    const status = input.action === 'pause' ? 'paused' : input.action === 'resume' ? 'active' : input.action === 'archive' ? 'archived' : 'draft';
    // Deactivating and archiving drop the published pointer; history stays.
    const keepsVersion = input.action === 'pause' || input.action === 'resume';
    await tx
      .update(workflow)
      .set({ status, ...(keepsVersion ? {} : { activeVersionId: null }), updatedAt: now })
      .where(eq(workflow.id, flow.id));
    if (binding) {
      const active = input.action === 'resume';
      // Resuming starts from now: times that passed while paused are not replayed.
      const schedule = active && binding.schedule ? { cursorAt: now, nextRunAt: nextRun(binding.schedule, now) } : {};
      await tx.update(triggerBinding).set({ active, ...schedule, updatedAt: now }).where(eq(triggerBinding.id, binding.id));
    }
    await audit(tx, now, { ...input, action: `workflow.${input.action}`, targetType: 'workflow', targetId: flow.id, targetLabel: flow.name });
  });
}

/** Turns an old version into a new draft revision; history is not rewritten. */
export async function restoreVersion(rt: Runtime, input: FlowScope & { number: number }): Promise<{ revision: number }> {
  const flow = await findWorkflow(rt.db, input.workspaceId, input.workflowId);
  const [version] = await rt.db
    .select()
    .from(workflowVersion)
    .where(and(eq(workflowVersion.workflowId, flow.id), eq(workflowVersion.number, input.number)));
  if (!version) throw notFound('Versão');
  const [current] = await rt.db.select({ revision: draft.revision }).from(draft).where(eq(draft.workflowId, flow.id));
  const saved = await saveDraft(rt, { ...input, document: version.document, baseRevision: current!.revision });
  if (!saved.ok) throw new DomainError('revision_conflict', 'O rascunho mudou durante a restauração.', 409);
  await audit(rt.db, rt.clock.now(), { ...input, action: 'workflow.restored', targetType: 'workflow', targetId: flow.id, targetLabel: flow.name, version: input.number });
  return { revision: saved.revision };
}
