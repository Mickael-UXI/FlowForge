import { ConnectorConfigError, lookupEffect, type ConnectorCall, type HttpResult } from '@flowforge/connectors';
import { createId, effect, outputRecord, run, stepAttempt, stepRun, timer, workspace, type RunError, type Transaction } from '@flowforge/db';
import {
  applyHttpSuccess,
  classifyOutcome,
  compileFlow,
  evaluateNode,
  isRepeatable,
  LIMITS,
  maskSensitive,
  nextDelayMs,
  parseRetryAfter,
  type CompiledFlow,
  type ErrorClass,
  type FlowNode,
  type JsonObject,
  type StepOutcome,
} from '@flowforge/engine';
import { and, count, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { resolveConnection } from './connections';
import type { Runtime } from './context';
import { emit } from './events';
import { finishRun } from './finish';

type RunRow = typeof run.$inferSelect;
type StepRow = typeof stepRun.$inferSelect;

export type AdvanceResult = 'finished' | 'suspended' | 'busy';
type Progress = AdvanceResult | 'continue';

/** Another worker took the run over; this one must stop writing. */
class LeaseLost extends Error {}

interface Context {
  rt: Runtime;
  current: RunRow;
  flow: CompiledFlow;
  node: FlowNode;
  step: StepRow;
  data: JsonObject;
  mask: <T>(value: T) => T;
}

async function claim(rt: Runtime, runId: string): Promise<boolean> {
  const now = rt.clock.now();
  const rows = await rt.db
    .update(run)
    .set({
      leaseOwner: rt.instanceId,
      leaseExpiresAt: new Date(now.getTime() + rt.leaseMs),
      status: sql`case when ${run.status} = 'queued' then 'running' else ${run.status} end`,
      startedAt: sql`coalesce(${run.startedAt}, ${now.toISOString()}::timestamptz)`,
      queueMs: sql`coalesce(${run.queueMs}, greatest(0, extract(epoch from (${now.toISOString()}::timestamptz - ${run.queuedAt})) * 1000)::int)`,
    })
    .where(
      and(
        eq(run.id, runId),
        sql`${run.status} in ('queued', 'running', 'cancel_requested')`,
        or(isNull(run.leaseExpiresAt), lt(run.leaseExpiresAt, now)),
      ),
    )
    .returning({ id: run.id });
  return rows.length > 0;
}

/** One transaction guarded by the lease and the revision read for this step. */
function guarded<T>(context: Context, work: (tx: Transaction, fresh: RunRow) => Promise<T>): Promise<T> {
  const { rt, current } = context;
  return rt.db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(run).where(eq(run.id, current.id)).for('update');
    if (!fresh || fresh.leaseOwner !== rt.instanceId || fresh.revision !== current.revision) throw new LeaseLost();
    return work(tx, fresh);
  });
}

const RELEASE = { leaseOwner: null, leaseExpiresAt: null } as const;

interface Completion {
  status?: 'succeeded' | 'handled_failure';
  port: string;
  data: JsonObject;
  output?: unknown;
  detail?: Record<string, unknown>;
  error?: RunError;
  handled?: boolean;
  /** Extra writes that must commit together with the transition. */
  before?: (tx: Transaction) => Promise<void>;
}

async function complete(context: Context, result: Completion): Promise<Progress> {
  const { rt, flow, node, step, mask } = context;
  return guarded(context, async (tx, fresh): Promise<Progress> => {
    const now = rt.clock.now();
    await result.before?.(tx);
    const status = result.status ?? 'succeeded';
    await tx
      .update(stepRun)
      .set({
        status,
        port: result.port,
        output: mask(result.output ?? result.data),
        detail: mask(result.detail ?? {}),
        error: result.error ?? null,
        finishedAt: now,
      })
      .where(eq(stepRun.id, step.id));
    await emit(tx, fresh, now, 'step.finished', node.id, { status, port: result.port });

    const next = flow.next(node.id, result.port);
    const handled = fresh.handled || Boolean(result.handled);
    const error = result.error ?? fresh.error;
    await tx
      .update(run)
      .set({ data: result.data, currentNodeId: next ?? null, handled, error, revision: fresh.revision + 1 })
      .where(eq(run.id, fresh.id));

    const updated = { ...fresh, data: result.data, handled, error };
    if (fresh.cancelRequestedAt) {
      await finishRun(tx, updated, 'cancelled', now);
      return 'finished';
    }
    if (!next) {
      await finishRun(tx, updated, handled ? 'completed_with_handling' : 'succeeded', now);
      return 'finished';
    }
    return 'continue';
  });
}

interface Failure {
  errorClass: ErrorClass;
  message: string;
  httpStatus?: number;
  detail?: Record<string, unknown>;
  before?: (tx: Transaction) => Promise<void>;
}

/** Takes the block's error output when connected; otherwise the run fails. */
async function fail(context: Context, failure: Failure): Promise<Progress> {
  const { rt, flow, node, step, data, current, mask } = context;
  const info: RunError = {
    nodeId: node.id,
    errorClass: failure.errorClass,
    message: failure.message,
    ...(failure.httpStatus ? { httpStatus: failure.httpStatus } : {}),
  };
  // The first error is kept; a failing handler is recorded next to it.
  const error: RunError = current.error ? { ...current.error, handlerError: { nodeId: node.id, message: failure.message } } : info;

  if (flow.next(node.id, 'error')) {
    return complete(context, {
      status: 'handled_failure',
      port: 'error',
      data: { ...data, erro: { bloco: node.label, tipo: failure.errorClass, mensagem: failure.message, status: failure.httpStatus ?? null } },
      output: { erro: failure.message },
      detail: failure.detail,
      error,
      handled: true,
      before: failure.before,
    });
  }
  return guarded(context, async (tx, fresh): Promise<Progress> => {
    const now = rt.clock.now();
    await failure.before?.(tx);
    await tx
      .update(stepRun)
      .set({ status: 'failed', error: info, detail: mask(failure.detail ?? {}), finishedAt: now })
      .where(eq(stepRun.id, step.id));
    await emit(tx, fresh, now, 'step.finished', node.id, { status: 'failed' });
    await finishRun(tx, fresh, fresh.cancelRequestedAt ? 'cancelled' : 'failed', now, error);
    return 'finished';
  });
}

async function waitStep(context: Context, seconds: number): Promise<Progress> {
  const { rt, node, step, current, data } = context;
  const [existing] = await rt.db
    .select()
    .from(timer)
    .where(and(eq(timer.runId, current.id), eq(timer.nodeId, node.id), eq(timer.kind, 'wait')));
  if (existing?.status === 'fired') return complete(context, { port: 'out', data, detail: { seconds } });

  return guarded(context, async (tx, fresh): Promise<Progress> => {
    const now = rt.clock.now();
    if (fresh.cancelRequestedAt) {
      await finishRun(tx, fresh, 'cancelled', now);
      return 'finished';
    }
    const ms = seconds * 1000;
    const dueAt = existing?.dueAt ?? new Date(now.getTime() + ms);
    if (!existing) {
      await tx.insert(timer).values({ id: createId('tmr'), workspaceId: fresh.workspaceId, runId: fresh.id, nodeId: node.id, kind: 'wait', dueAt, createdAt: now });
      await tx.update(stepRun).set({ status: 'waiting', waitMs: ms, detail: { seconds, dueAt: dueAt.toISOString() } }).where(eq(stepRun.id, step.id));
      await emit(tx, fresh, now, 'step.waiting', node.id, { dueAt: dueAt.toISOString() });
    }
    await tx
      .update(run)
      .set({ status: 'waiting', ...RELEASE, waitTotalMs: fresh.waitTotalMs + (existing ? 0 : ms), revision: fresh.revision + 1 })
      .where(eq(run.id, fresh.id));
    return 'suspended';
  });
}

async function recordStep(context: Context, outcome: Extract<StepOutcome, { kind: 'record' }>): Promise<Progress> {
  const { rt, node, current, data, flow, mask } = context;
  const effectKey = `run:${current.effectScope}:node:${node.id}`;
  return complete(context, {
    port: 'out',
    data,
    output: { lista: outcome.list, registro: outcome.value },
    detail: { list: outcome.list, hasNext: Boolean(flow.next(node.id, 'out')) },
    before: async (tx) => {
      // The unique effect key makes a redelivered job harmless.
      await tx
        .insert(outputRecord)
        .values({
          id: createId('rec'),
          workspaceId: current.workspaceId,
          workflowId: current.workflowId,
          runId: current.id,
          nodeId: node.id,
          effectKey,
          list: outcome.list,
          mode: current.mode,
          value: mask(outcome.value),
          createdAt: rt.clock.now(),
        })
        .onConflictDoNothing({ target: outputRecord.effectKey });
    },
  });
}

const describeFailure = (result: HttpResult): string => {
  if (result.transport === 'response') return `A API respondeu ${result.status}.`;
  if (result.transport === 'not_sent') return 'Não foi possível conectar à API.';
  return 'A requisição foi enviada, mas a resposta não chegou.';
};

async function httpStep(context: Context, outcome: Extract<StepOutcome, { kind: 'http' }>): Promise<Progress> {
  const { rt, node, step, current, data, flow, mask } = context;
  const spec = outcome.request;
  const key = `run:${current.effectScope}:node:${node.id}`;

  const [existing] = await rt.db.select().from(effect).where(eq(effect.key, key));
  if (existing?.status === 'confirmed') {
    const status = existing.httpStatus ?? 200;
    return complete(context, {
      port: 'out',
      data: applyHttpSuccess(data, spec.as, existing.response, { status, duracaoMs: 0 }),
      output: existing.response,
      detail: { method: spec.method, path: spec.path, reused: true },
    });
  }

  const resolved = await resolveConnection(rt, current.workspaceId, current.connectionRefs[spec.connectionKey], spec.connectionKey);
  if (!resolved.ok) return fail(context, { errorClass: 'configuration', message: resolved.message });

  const call: ConnectorCall = {
    connection: resolved.connection,
    secret: resolved.secret,
    request: spec,
    idempotencyKey: key,
    demo: { scenario: current.demoScenario ?? '', runKey: current.id },
  };
  const { supportsIdempotency } = resolved.connection;
  const detail = { method: spec.method, path: spec.path, connection: spec.connectionKey };

  const confirmEffect = (tx: Transaction, response: unknown, httpStatus: number) =>
    tx.update(effect).set({ status: 'confirmed', response, httpStatus, updatedAt: rt.clock.now() }).where(eq(effect.key, key));
  const closeAttempt = (tx: Transaction, attemptId: string, patch: Partial<typeof stepAttempt.$inferInsert>) =>
    tx.update(stepAttempt).set({ finishedAt: rt.clock.now(), ...patch }).where(eq(stepAttempt.id, attemptId));
  const succeed = (attemptId: string, body: unknown, status: number, duracaoMs: number, note?: string) =>
    complete(context, {
      port: 'out',
      data: applyHttpSuccess(data, spec.as, body, { status, duracaoMs }),
      output: body,
      detail: { ...detail, httpStatus: status, ...(note ? { note } : {}) },
      before: async (tx) => {
        await closeAttempt(tx, attemptId, { outcome: 'success', httpStatus: status, durationMs: duracaoMs, message: note ?? null });
        await confirmEffect(tx, body ?? null, status);
      },
    });
  const awaitPerson = (attemptId: string, message: string) =>
    guarded(context, async (tx, fresh): Promise<Progress> => {
      const now = rt.clock.now();
      await closeAttempt(tx, attemptId, { outcome: 'uncertain', errorClass: 'uncertain_effect', message });
      await tx.update(effect).set({ status: 'uncertain', updatedAt: now }).where(eq(effect.key, key));
      await tx.update(stepRun).set({ status: 'uncertain', detail }).where(eq(stepRun.id, step.id));
      await tx
        .update(run)
        .set({
          status: 'awaiting_confirmation',
          ...RELEASE,
          currentNodeId: node.id,
          error: fresh.error ?? { nodeId: node.id, errorClass: 'uncertain_effect', message },
          revision: fresh.revision + 1,
        })
        .where(eq(run.id, fresh.id));
      await emit(tx, fresh, now, 'step.uncertain', node.id, { message });
      return 'suspended';
    });

  // An attempt still "running" means a worker died before recording it.
  const [interrupted] = await rt.db
    .select()
    .from(stepAttempt)
    .where(and(eq(stepAttempt.stepId, step.id), eq(stepAttempt.outcome, 'running')));
  if (interrupted) {
    const known = supportsIdempotency ? await lookupEffect(call, rt.connectors) : undefined;
    if (known?.found) return succeed(interrupted.id, known.response, 200, 0, 'Confirmado no provedor após reinício do executor.');
    const message = 'O executor reiniciou antes de registrar o resultado.';
    if (!isRepeatable(spec.method, supportsIdempotency)) return awaitPerson(interrupted.id, message);
    await rt.db.update(stepAttempt).set({ outcome: 'uncertain', message, finishedAt: rt.clock.now() }).where(eq(stepAttempt.id, interrupted.id));
  }

  const number = step.attemptCount + 1;
  const attemptId = createId('att');
  const stopped = await guarded(context, async (tx, fresh) => {
    const now = rt.clock.now();
    if (fresh.cancelRequestedAt) {
      await finishRun(tx, fresh, 'cancelled', now);
      return true;
    }
    // Recorded before calling, so an interruption leaves a trace.
    await tx.insert(stepAttempt).values({ id: attemptId, workspaceId: fresh.workspaceId, runId: fresh.id, stepId: step.id, nodeId: node.id, number, startedAt: now, outcome: 'running' });
    await tx.update(stepRun).set({ status: 'running', attemptCount: number, detail }).where(eq(stepRun.id, step.id));
    await tx
      .insert(effect)
      .values({ key, workspaceId: fresh.workspaceId, runId: fresh.id, nodeId: node.id, status: 'in_flight', createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: effect.key, set: { status: 'in_flight', runId: fresh.id, updatedAt: now } });
    await emit(tx, fresh, now, 'attempt.started', node.id, { number, max: spec.maxAttempts });
    return false;
  });
  if (stopped) return 'finished';

  let result: HttpResult;
  try {
    result = await rt.limiter.run(current.workspaceId, resolved.connectionId, () => rt.call(call, rt.connectors));
  } catch (error) {
    if (!(error instanceof ConnectorConfigError)) throw error;
    return fail(context, {
      errorClass: 'configuration',
      message: error.message,
      detail,
      before: async (tx) => {
        await closeAttempt(tx, attemptId, { outcome: 'permanent', errorClass: 'configuration', message: error.message });
        await tx.update(effect).set({ status: 'failed' }).where(eq(effect.key, key));
      },
    });
  }

  const status = result.transport === 'response' ? result.status : undefined;
  const verdict = classifyOutcome({ method: spec.method, idempotencySupported: supportsIdempotency, transport: result.transport, status });

  if (result.transport === 'lost' && supportsIdempotency) {
    const known = await lookupEffect(call, rt.connectors);
    if (known?.found) return succeed(attemptId, known.response, 200, result.durationMs, 'Resposta perdida; o provedor confirmou o efeito.');
  }
  if (verdict === 'success' && result.transport === 'response') {
    const note = result.truncated ? 'Resposta maior que o limite; o conteúdo não foi guardado.' : undefined;
    return succeed(attemptId, result.body, result.status, result.durationMs, note);
  }

  const message = describeFailure(result);
  const attemptPatch = { httpStatus: status ?? null, durationMs: result.durationMs, message };
  const failEffect = (tx: Transaction) => tx.update(effect).set({ status: 'failed', httpStatus: status ?? null, updatedAt: rt.clock.now() }).where(eq(effect.key, key));

  if (verdict === 'uncertain') return awaitPerson(attemptId, `${message} Confira no sistema de destino antes de reenviar.`);

  if (verdict === 'retryable') {
    const now = rt.clock.now();
    const retryAfter = result.transport === 'response' ? parseRetryAfter(result.retryAfter, now) : undefined;
    const delay = nextDelayMs({ attempt: number, baseDelayMs: spec.baseDelayMs, jitterRatio: rt.jitterRatio, retryAfterMs: retryAfter });
    const errorClass: ErrorClass = status === 429 ? 'rate_limited' : 'temporary';

    if (number < spec.maxAttempts && step.waitMs + delay <= LIMITS.maxRetryWaitMs) {
      return guarded(context, async (tx, fresh): Promise<Progress> => {
        const dueAt = new Date(now.getTime() + delay);
        await closeAttempt(tx, attemptId, { ...attemptPatch, outcome: 'retryable', errorClass, nextAttemptAt: dueAt });
        await failEffect(tx);
        if (fresh.cancelRequestedAt) {
          await finishRun(tx, fresh, 'cancelled', now);
          return 'finished';
        }
        await tx.insert(timer).values({ id: createId('tmr'), workspaceId: fresh.workspaceId, runId: fresh.id, nodeId: node.id, kind: 'retry', dueAt, createdAt: now });
        await tx.update(stepRun).set({ status: 'waiting', waitMs: step.waitMs + delay }).where(eq(stepRun.id, step.id));
        await tx
          .update(run)
          .set({ status: 'retry_scheduled', ...RELEASE, currentNodeId: node.id, waitTotalMs: fresh.waitTotalMs + delay, revision: fresh.revision + 1 })
          .where(eq(run.id, fresh.id));
        await emit(tx, fresh, now, 'step.retry_scheduled', node.id, {
          message: `${message} Nova tentativa em ${Math.ceil(delay / 1000)} s. Tentativa ${number + 1} de ${spec.maxAttempts}.`,
          dueAt: dueAt.toISOString(),
        });
        return 'suspended';
      });
    }
    return fail(context, {
      errorClass,
      message: `${message} Tentativas esgotadas (${number} de ${spec.maxAttempts}).`,
      httpStatus: status,
      detail: { ...detail, httpStatus: status },
      before: async (tx) => {
        await closeAttempt(tx, attemptId, { ...attemptPatch, outcome: 'retryable', errorClass });
        await failEffect(tx);
      },
    });
  }

  const errorClass: ErrorClass = status === 401 || status === 403 ? 'configuration' : 'permanent';
  return fail(context, {
    errorClass,
    message,
    httpStatus: status,
    detail: { ...detail, httpStatus: status, response: result.transport === 'response' ? mask(result.body) : null, hasErrorPath: Boolean(flow.next(node.id, 'error')) },
    before: async (tx) => {
      await closeAttempt(tx, attemptId, { ...attemptPatch, outcome: 'permanent', errorClass });
      await failEffect(tx);
    },
  });
}

async function ensureStep(rt: Runtime, current: RunRow, node: FlowNode, data: JsonObject, mask: Context['mask']): Promise<StepRow> {
  const where = and(eq(stepRun.runId, current.id), eq(stepRun.nodeId, node.id));
  const [existing] = await rt.db.select().from(stepRun).where(where);
  if (existing) return existing;
  await rt.db.transaction(async (tx) => {
    const [total] = await tx.select({ value: count() }).from(stepRun).where(eq(stepRun.runId, current.id));
    const now = rt.clock.now();
    await tx
      .insert(stepRun)
      .values({ id: createId('stp'), workspaceId: current.workspaceId, runId: current.id, nodeId: node.id, nodeType: node.type, label: node.label, position: total!.value, status: 'running', input: mask(data), startedAt: now })
      .onConflictDoNothing();
    await emit(tx, current, now, 'step.started', node.id);
  });
  const [created] = await rt.db.select().from(stepRun).where(where);
  return created!;
}

async function advanceOne(rt: Runtime, runId: string): Promise<Progress> {
  const [current] = await rt.db.select().from(run).where(eq(run.id, runId));
  if (!current || current.leaseOwner !== rt.instanceId) return 'busy';
  const now = rt.clock.now();

  const stop = async (status: 'cancelled' | 'failed', error = current.error) => {
    await rt.db.transaction((tx) => finishRun(tx, current, status, now, error));
    return 'finished' as const;
  };
  if (current.cancelRequestedAt) return stop('cancelled');
  if (now > current.deadlineAt) return stop('failed', { errorClass: 'permanent', message: 'A duração máxima da execução foi excedida.' });
  await rt.db.update(run).set({ leaseExpiresAt: new Date(now.getTime() + rt.leaseMs) }).where(eq(run.id, runId));

  const flow = compileFlow(current.snapshot);
  const node = flow.nodes.get(current.currentNodeId ?? flow.trigger.id);
  if (!node) return stop('failed', { errorClass: 'configuration', message: 'O bloco atual não existe nesta versão.' });

  const [space] = await rt.db.select({ settings: workspace.settings }).from(workspace).where(eq(workspace.id, current.workspaceId));
  const mask = <T>(value: T): T => maskSensitive(value, space?.settings.maskedKeys ?? []);
  const data = (current.data ?? current.input ?? {}) as JsonObject;
  const step = await ensureStep(rt, current, node, data, mask);
  const context: Context = { rt, current, flow, node, step, data, mask };

  const outcome = evaluateNode(node, data);
  switch (outcome.kind) {
    case 'route':
      return complete(context, { port: outcome.port, data: outcome.data, detail: outcome.detail });
    case 'record':
      return recordStep(context, outcome);
    case 'wait':
      return waitStep(context, outcome.seconds);
    case 'http':
      return httpStep(context, outcome);
    case 'fail':
      return fail(context, { errorClass: outcome.errorClass, message: outcome.message, detail: outcome.detail });
  }
}

/**
 * Runs a claimed execution until it ends or has to wait. Safe to call twice for
 * the same run: only the lease holder writes. On an unexpected crash the lease
 * simply expires and the reconciler queues the run again.
 */
export async function advanceRun(rt: Runtime, runId: string): Promise<AdvanceResult> {
  if (!(await claim(rt, runId))) return 'busy';
  try {
    // Every block runs at most once, plus one pass per retry or wait.
    for (let pass = 0; pass <= LIMITS.maxNodes + 1; pass += 1) {
      const progress = await advanceOne(rt, runId);
      if (progress !== 'continue') return progress;
    }
    throw new Error(`A execução ${runId} passou do limite de passos.`);
  } catch (error) {
    if (error instanceof LeaseLost) return 'busy';
    throw error;
  }
}
