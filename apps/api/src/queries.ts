import { connection, type Database, draft, outputRecord, run, runEvent, stepAttempt, stepRun, triggerDelivery, workflow, workflowVersion } from '@flowforge/db';
import {
  isTerminal,
  maskSensitive,
  type FlowSummary,
  type ModeMetrics,
  type RecordView,
  type RunDetail,
  type RunSummary,
  type StepView,
} from '@flowforge/engine';
import { notFound } from '@flowforge/runtime';
import { and, asc, desc, eq, gte, isNull, sql, type SQL } from 'drizzle-orm';

type RunRow = typeof run.$inferSelect;

export function toRunSummary(row: RunRow, workflowName: string): RunSummary {
  const stoppedId = row.status === 'succeeded' ? null : (row.error?.nodeId ?? row.currentNodeId);
  const end = row.finishedAt;
  return {
    id: row.id,
    workflowId: row.workflowId,
    workflowName,
    mode: row.mode,
    triggerKind: row.triggerKind,
    status: row.status,
    versionNumber: row.versionNumber,
    queuedAt: row.queuedAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: end?.toISOString() ?? null,
    queueMs: row.queueMs,
    durationMs: end && row.startedAt ? end.getTime() - row.startedAt.getTime() : null,
    waitTotalMs: row.waitTotalMs,
    stoppedAt: row.snapshot.nodes.find((node) => node.id === stoppedId)?.label ?? null,
    errorMessage: row.error?.message ?? null,
    originRunId: row.originRunId,
    retryMode: row.retryMode,
  };
}

export async function runSummaries(db: Database, where: SQL | undefined, limit: number): Promise<{ row: RunRow; summary: RunSummary }[]> {
  const rows = await db
    .select({ run, name: workflow.name })
    .from(run)
    .innerJoin(workflow, eq(workflow.id, run.workflowId))
    .where(where)
    .orderBy(desc(run.queuedAt), desc(run.id))
    .limit(limit);
  return rows.map((item) => ({ row: item.run, summary: toRunSummary(item.run, item.name) }));
}

export const toRecordView = (row: typeof outputRecord.$inferSelect): RecordView => ({
  id: row.id,
  list: row.list,
  mode: row.mode,
  runId: row.runId,
  workflowId: row.workflowId,
  value: row.value,
  createdAt: row.createdAt.toISOString(),
});

export async function findRun(db: Database, workspaceId: string, runId: string) {
  const [found] = await db
    .select({ run, name: workflow.name })
    .from(run)
    .innerJoin(workflow, eq(workflow.id, run.workflowId))
    .where(and(eq(run.id, runId), eq(run.workspaceId, workspaceId)));
  if (!found) throw notFound('Execução');
  return found;
}

export async function loadRunDetail(db: Database, workspaceId: string, runId: string, maskedKeys: string[]): Promise<RunDetail> {
  const found = await findRun(db, workspaceId, runId);
  const row = found.run;
  const [steps, attempts, records, [delivery]] = await Promise.all([
    db.select().from(stepRun).where(eq(stepRun.runId, runId)).orderBy(asc(stepRun.position)),
    db.select().from(stepAttempt).where(eq(stepAttempt.runId, runId)).orderBy(asc(stepAttempt.number)),
    db.select().from(outputRecord).where(eq(outputRecord.runId, runId)).orderBy(asc(outputRecord.createdAt)),
    db.select({ eventId: triggerDelivery.eventId }).from(triggerDelivery).where(eq(triggerDelivery.runId, runId)),
  ]);
  const views: StepView[] = steps.map((step) => ({
    nodeId: step.nodeId,
    nodeType: step.nodeType,
    label: step.label,
    status: step.status,
    port: step.port,
    input: step.input,
    output: step.output,
    detail: step.detail,
    error: step.error,
    waitMs: step.waitMs,
    startedAt: step.startedAt?.toISOString() ?? null,
    finishedAt: step.finishedAt?.toISOString() ?? null,
    attempts: attempts
      .filter((attempt) => attempt.stepId === step.id)
      .map((attempt) => ({
        number: attempt.number,
        outcome: attempt.outcome,
        httpStatus: attempt.httpStatus,
        errorClass: attempt.errorClass,
        message: attempt.message,
        startedAt: attempt.startedAt.toISOString(),
        durationMs: attempt.durationMs,
        nextAttemptAt: attempt.nextAttemptAt?.toISOString() ?? null,
      })),
  }));
  const terminal = isTerminal(row.status);
  const payloadRemoved = Boolean(row.payloadRemovedAt);
  return {
    ...toRunSummary(row, found.name),
    eventId: delivery?.eventId ?? null,
    document: row.snapshot,
    input: maskSensitive(row.input, maskedKeys),
    error: row.error,
    steps: views,
    records: records.map(toRecordView),
    lastSeq: row.seq,
    payloadRemoved,
    actions: {
      cancel: !terminal && row.status !== 'cancel_requested',
      resume: (row.status === 'failed' || row.status === 'cancelled') && !payloadRemoved,
      rerun: terminal && !payloadRemoved,
      resolve: row.status === 'awaiting_confirmation',
    },
  };
}

export async function eventsAfter(db: Database, runId: string, after: number, limit = 200) {
  const rows = await db
    .select()
    .from(runEvent)
    .where(and(eq(runEvent.runId, runId), sql`${runEvent.seq} > ${after}`))
    .orderBy(asc(runEvent.seq))
    .limit(limit);
  return rows.map((row) => ({ seq: row.seq, type: row.type, nodeId: row.nodeId, data: row.data, createdAt: row.createdAt.toISOString() }));
}

export async function flowSummaries(db: Database, where: SQL | undefined, limit: number): Promise<{ updatedAt: Date; summary: FlowSummary }[]> {
  const rows = await db
    .select({ workflow, revision: draft.revision, version: workflowVersion.number })
    .from(workflow)
    .innerJoin(draft, eq(draft.workflowId, workflow.id))
    .leftJoin(workflowVersion, eq(workflowVersion.id, workflow.activeVersionId))
    .where(and(isNull(workflow.deletedAt), where))
    .orderBy(desc(workflow.updatedAt), desc(workflow.id))
    .limit(limit);
  return rows.map(({ workflow: row, revision, version }) => ({
    updatedAt: row.updatedAt,
    summary: {
      id: row.id,
      name: row.name,
      summary: row.summary,
      category: row.category,
      folder: row.folder,
      status: row.status,
      triggerKind: row.triggerKind,
      activeVersion: version,
      revision,
      updatedAt: row.updatedAt.toISOString(),
    },
  }));
}

/** Counted from stored runs only; missing samples stay empty. */
export async function modeMetrics(db: Database, workspaceId: string, mode: 'test' | 'live', since: Date): Promise<ModeMetrics> {
  const scope = and(eq(run.workspaceId, workspaceId), eq(run.mode, mode), gte(run.queuedAt, since));
  const [totals] = await db
    .select({
      runs: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where ${run.status} = 'failed'))::int`,
      handled: sql<number>`(count(*) filter (where ${run.status} = 'completed_with_handling'))::int`,
      recovered: sql<number>`(count(*) filter (where ${run.status} = 'succeeded' and exists (
        select 1 from ${stepAttempt} where ${stepAttempt.runId} = ${run.id} and ${stepAttempt.outcome} = 'retryable')))::int`,
      duration: sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from (${run.finishedAt} - ${run.startedAt})) * 1000)`,
      queue: sql<number | null>`percentile_cont(0.5) within group (order by ${run.queueMs})`,
    })
    .from(run)
    .where(scope);
  const attempts = await db
    .select({
      connection: sql<string>`coalesce(${stepRun.detail} ->> 'connection', 'desconhecida')`,
      attempts: sql<number>`count(*)::int`,
      failures: sql<number>`(count(*) filter (where ${stepAttempt.outcome} <> 'success'))::int`,
    })
    .from(stepAttempt)
    .innerJoin(run, eq(run.id, stepAttempt.runId))
    .innerJoin(stepRun, eq(stepRun.id, stepAttempt.stepId))
    .where(scope)
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const rounded = (value: number | null | undefined) => (value === null || value === undefined ? null : Math.round(Number(value)));
  return {
    runs: totals!.runs,
    failed: totals!.failed,
    handled: totals!.handled,
    recoveredByRetry: totals!.recovered,
    medianDurationMs: rounded(totals!.duration),
    medianQueueMs: rounded(totals!.queue),
    attemptsByConnection: attempts,
  };
}

export async function workspaceConnections(db: Database, workspaceId: string) {
  return db.select().from(connection).where(eq(connection.workspaceId, workspaceId));
}
