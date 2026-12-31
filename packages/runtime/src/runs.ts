import { createId, draft, effect, run, stepRun, workflow, workflowVersion, type Executor, type Transaction } from '@flowforge/db';
import { applyHttpSuccess, checkInput, compileFlow, isTerminal, LIMITS, type FlowDocument, type JsonObject, type ValidationReport } from '@flowforge/engine';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { audit } from './audit';
import { captureConnectionRefs } from './connections';
import type { Runtime } from './context';
import { DomainError, notFound } from './errors';
import { emit, enqueue } from './events';
import { finishRun } from './finish';
import { validateForPublish } from './workflows';

type RunRow = typeof run.$inferSelect;
export type TriggerKind = 'manual' | 'webhook' | 'schedule';

export interface NewRun {
  workspaceId: string;
  workflowId: string;
  versionId: string | null;
  versionNumber: number | null;
  snapshot: FlowDocument;
  mode: 'test' | 'live';
  triggerKind: TriggerKind;
  input: JsonObject;
  intentKey?: string;
  demoScenario?: string | null;
  createdBy?: string | null;
  originRunId?: string;
  retryMode?: 'resume' | 'rerun';
  effectScope?: string;
  startNodeId?: string;
  data?: Record<string, unknown>;
}

/** Persists the run and its queue entry atomically. One per intent key. */
export async function insertRun(rt: Runtime, tx: Transaction, input: NewRun): Promise<{ runId: string; duplicate: boolean }> {
  const now = rt.clock.now();
  const id = createId('run');
  const inserted = await tx
    .insert(run)
    .values({
      id,
      workspaceId: input.workspaceId,
      workflowId: input.workflowId,
      versionId: input.versionId,
      versionNumber: input.versionNumber,
      snapshot: input.snapshot,
      mode: input.mode,
      triggerKind: input.triggerKind,
      status: 'queued',
      input: input.input,
      data: input.data ?? input.input,
      currentNodeId: input.startNodeId ?? null,
      queuedAt: now,
      deadlineAt: new Date(now.getTime() + LIMITS.maxRunDurationMs),
      connectionRefs: await captureConnectionRefs(tx, input.workspaceId, input.snapshot),
      intentKey: input.intentKey ?? null,
      demoScenario: input.demoScenario ?? null,
      createdBy: input.createdBy ?? null,
      originRunId: input.originRunId ?? null,
      retryMode: input.retryMode ?? null,
      effectScope: input.effectScope ?? id,
    })
    .onConflictDoNothing({ target: [run.workspaceId, run.intentKey] })
    .returning({ id: run.id });

  if (!inserted.length) {
    const [existing] = await tx
      .select({ id: run.id })
      .from(run)
      .where(and(eq(run.workspaceId, input.workspaceId), eq(run.intentKey, input.intentKey!)));
    return { runId: existing!.id, duplicate: true };
  }
  const identity = { id, workspaceId: input.workspaceId };
  await emit(tx, identity, now, 'run.queued', null, { mode: input.mode, trigger: input.triggerKind });
  await enqueue(tx, identity, 0, now);
  return { runId: id, duplicate: false };
}

export async function findWorkflow(db: Executor, workspaceId: string, workflowId: string) {
  const [row] = await db
    .select()
    .from(workflow)
    .where(and(eq(workflow.id, workflowId), eq(workflow.workspaceId, workspaceId), isNull(workflow.deletedAt)));
  if (!row) throw notFound('Fluxo');
  return row;
}

export const scheduleInput = (at: Date, timezone: string): JsonObject => ({
  agendadoPara: at.toISOString(),
  fuso: timezone,
  dataLocal: new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at),
});

export interface StartRunInput {
  workspaceId: string;
  userId: string;
  workflowId: string;
  /** `draft` is a test of a snapshot; `published` runs the active version. */
  target: 'draft' | 'published';
  input?: unknown;
  intentKey: string;
  demoScenario?: string;
}

export type StartRunResult =
  | { ok: true; runId: string; duplicate: boolean }
  | { ok: false; message: string; report?: ValidationReport };

export async function startRun(rt: Runtime, request: StartRunInput): Promise<StartRunResult> {
  const flow = await findWorkflow(rt.db, request.workspaceId, request.workflowId);
  let document: FlowDocument;
  let version: { id: string; number: number } | null = null;

  if (request.target === 'draft') {
    const [current] = await rt.db.select().from(draft).where(eq(draft.workflowId, flow.id));
    document = current!.document;
    const report = await validateForPublish(rt.db, request.workspaceId, document);
    if (report.errors.length) return { ok: false, message: 'Corrija os erros do fluxo antes de testar.', report };
  } else {
    if (flow.status !== 'active' || !flow.activeVersionId) return { ok: false, message: 'O fluxo não está ativo.' };
    const [active] = await rt.db.select().from(workflowVersion).where(eq(workflowVersion.id, flow.activeVersionId));
    document = active!.document;
    version = { id: active!.id, number: active!.number };
  }

  const trigger = compileFlow(document).trigger;
  const kind = trigger.type.slice('trigger.'.length) as TriggerKind;
  let input: unknown = request.input ?? trigger.config.sample ?? {};
  if (kind === 'schedule' && Object.keys(input as object).length === 0) {
    input = scheduleInput(rt.clock.now(), String(trigger.config.timezone));
  }
  const checked = checkInput(input);
  if (!checked.ok) return { ok: false, message: checked.reason };

  const result = await rt.db.transaction(async (tx) => {
    const created = await insertRun(rt, tx, {
      workspaceId: request.workspaceId,
      workflowId: flow.id,
      versionId: version?.id ?? null,
      versionNumber: version?.number ?? null,
      snapshot: document,
      mode: request.target === 'draft' ? 'test' : 'live',
      triggerKind: kind,
      input: input as JsonObject,
      intentKey: `${flow.id}:${request.intentKey}`,
      demoScenario: request.demoScenario ?? null,
      createdBy: request.userId,
    });
    if (!created.duplicate) {
      await audit(tx, rt.clock.now(), {
        workspaceId: request.workspaceId,
        userId: request.userId,
        action: request.target === 'draft' ? 'run.tested' : 'run.started',
        targetType: 'run',
        targetId: created.runId,
        targetLabel: flow.name,
      });
    }
    return created;
  });
  return { ok: true, ...result };
}

interface RunScope {
  workspaceId: string;
  userId: string;
  runId: string;
}

async function lockRunFor(tx: Transaction, scope: RunScope): Promise<RunRow> {
  const [row] = await tx
    .select()
    .from(run)
    .where(and(eq(run.id, scope.runId), eq(run.workspaceId, scope.workspaceId)))
    .for('update');
  if (!row) throw notFound('Execução');
  return row;
}

/** Idempotent. A call already in flight finishes and is recorded first. */
export async function cancelRun(rt: Runtime, scope: RunScope): Promise<{ status: RunRow['status'] }> {
  return rt.db.transaction(async (tx) => {
    const current = await lockRunFor(tx, scope);
    if (isTerminal(current.status) || current.status === 'cancel_requested') return { status: current.status };
    const now = rt.clock.now();
    await audit(tx, now, { ...scope, action: 'run.cancelled', targetType: 'run', targetId: current.id });
    if (current.leaseExpiresAt && current.leaseExpiresAt > now) {
      await tx.update(run).set({ cancelRequestedAt: now, status: 'cancel_requested' }).where(eq(run.id, current.id));
      await emit(tx, current, now, 'run.cancel_requested');
      return { status: 'cancel_requested' as const };
    }
    await tx.update(run).set({ cancelRequestedAt: now }).where(eq(run.id, current.id));
    await finishRun(tx, current, 'cancelled', now);
    return { status: 'cancelled' as const };
  });
}

export type RetryResult = { ok: true; runId: string } | { ok: false; message: string };

/**
 * `resume` continues from the failed block and protects confirmed effects.
 * `rerun` starts again from the trigger, so actions happen again.
 */
export async function retryRun(
  rt: Runtime,
  input: RunScope & { mode: 'resume' | 'rerun'; demoScenario?: string },
): Promise<RetryResult> {
  return rt.db.transaction(async (tx): Promise<RetryResult> => {
    const origin = await lockRunFor(tx, input);
    if (!isTerminal(origin.status)) return { ok: false, message: 'A execução ainda não terminou (ou aguarda conferência).' };
    if (origin.payloadRemovedAt || !origin.input) return { ok: false, message: 'Os dados desta execução já foram removidos pela retenção.' };

    const base: NewRun = {
      workspaceId: origin.workspaceId,
      workflowId: origin.workflowId,
      versionId: origin.versionId,
      versionNumber: origin.versionNumber,
      snapshot: origin.snapshot,
      mode: origin.mode,
      triggerKind: origin.triggerKind,
      input: origin.input as JsonObject,
      originRunId: origin.id,
      retryMode: input.mode,
      demoScenario: input.demoScenario ?? origin.demoScenario,
      createdBy: input.userId,
    };

    let steps: (typeof stepRun.$inferSelect)[] = [];
    if (input.mode === 'resume') {
      if (origin.status !== 'failed' && origin.status !== 'cancelled') {
        return { ok: false, message: 'Só é possível retomar uma execução que falhou ou foi cancelada.' };
      }
      steps = await tx.select().from(stepRun).where(eq(stepRun.runId, origin.id)).orderBy(asc(stepRun.position));
      const stopped = steps.find((step) => step.status === 'failed') ?? steps.find((step) => step.status === 'cancelled');
      if (!stopped) return { ok: false, message: 'Não há um bloco para retomar.' };
      const unsure = await tx
        .select({ key: effect.key })
        .from(effect)
        .where(and(eq(effect.runId, origin.id), inArray(effect.status, ['uncertain', 'in_flight'])));
      if (unsure.length) return { ok: false, message: 'Há um efeito sem confirmação. Confira o sistema externo antes de repetir.' };
      steps = steps.filter((step) => step.position < stopped.position && (step.status === 'succeeded' || step.status === 'handled_failure'));
      base.startNodeId = stopped.nodeId;
      base.data = origin.data ?? origin.input;
      base.effectScope = origin.effectScope;
    }

    const created = await insertRun(rt, tx, base);
    if (steps.length) {
      await tx.insert(stepRun).values(
        steps.map((step, index) => ({
          ...step,
          id: createId('stp'),
          runId: created.runId,
          position: index,
          detail: { ...step.detail, reused: true },
        })),
      );
    }
    await audit(tx, rt.clock.now(), { ...input, action: `run.${input.mode}`, targetType: 'run', targetId: created.runId });
    return { ok: true, runId: created.runId };
  });
}

/** A person checked the external system and says what happened. */
export async function resolveUncertain(rt: Runtime, input: RunScope & { decision: 'applied' | 'resend' }): Promise<void> {
  await rt.db.transaction(async (tx) => {
    const current = await lockRunFor(tx, input);
    if (current.status !== 'awaiting_confirmation' || !current.currentNodeId) {
      throw new DomainError('not_awaiting', 'Esta execução não está aguardando conferência.', 409);
    }
    const now = rt.clock.now();
    const nodeId = current.currentNodeId;
    const key = `run:${current.effectScope}:node:${nodeId}`;
    const stepWhere = and(eq(stepRun.runId, current.id), eq(stepRun.nodeId, nodeId));
    const node = current.snapshot.nodes.find((item) => item.id === nodeId)!;
    await audit(tx, now, { ...input, action: `run.resolved_${input.decision}`, targetType: 'run', targetId: current.id });

    if (input.decision === 'resend') {
      await tx.update(effect).set({ status: 'failed', updatedAt: now }).where(eq(effect.key, key));
      await tx.update(stepRun).set({ status: 'running' }).where(stepWhere);
    } else {
      const response = { confirmadoManualmente: true };
      await tx.update(effect).set({ status: 'confirmed', response, updatedAt: now }).where(eq(effect.key, key));
      await tx.update(stepRun).set({ status: 'succeeded', port: 'out', output: response, finishedAt: now }).where(stepWhere);
      const data = applyHttpSuccess((current.data ?? {}) as JsonObject, String(node.config.as), response);
      const next = compileFlow(current.snapshot).next(nodeId, 'out');
      await tx.update(run).set({ data, currentNodeId: next ?? null }).where(eq(run.id, current.id));
      if (!next) {
        await finishRun(tx, { ...current, data }, current.handled ? 'completed_with_handling' : 'succeeded', now);
        return;
      }
    }
    await tx.update(run).set({ status: 'queued', revision: current.revision + 1 }).where(eq(run.id, current.id));
    await emit(tx, current, now, 'run.confirmed', nodeId, { decision: input.decision });
    await enqueue(tx, current, current.revision + 1, now);
  });
}
