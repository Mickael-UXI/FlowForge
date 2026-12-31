import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { FlowDocument } from '@flowforge/engine';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const at = (name: string) => timestamp(name, { withTimezone: true });
const json = <T>(name: string) => jsonb(name).$type<T>();

/* ---------- Authentication (tables required by better-auth) ---------- */

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: at('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: at('access_token_expires_at'),
    refreshTokenExpiresAt: at('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('account_user_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: at('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

/* ---------- Workspaces ---------- */

export interface WorkspaceSettings {
  /** Extra keys masked in samples, history and records. */
  maskedKeys: string[];
  /** Run payloads older than this are removed; the summary stays. */
  retentionDays: number;
  demoDismissed?: boolean;
}

export const workspace = pgTable('workspace', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  settings: json<WorkspaceSettings>('settings').notNull(),
  createdAt: createdAt(),
});

const workspaceId = () =>
  text('workspace_id')
    .notNull()
    .references(() => workspace.id, { onDelete: 'cascade' });

export const membership = pgTable(
  'membership',
  {
    workspaceId: workspaceId(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').$type<'owner' | 'editor' | 'operator' | 'viewer'>().notNull(),
    canUseCredentials: boolean('can_use_credentials').notNull().default(false),
    canPublish: boolean('can_publish').notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.userId] }), index('membership_user_idx').on(table.userId)],
);

export const invitation = pgTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    email: text('email').notNull(),
    role: text('role').$type<'owner' | 'editor' | 'operator' | 'viewer'>().notNull(),
    canUseCredentials: boolean('can_use_credentials').notNull().default(false),
    canPublish: boolean('can_publish').notNull().default(false),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: at('expires_at').notNull(),
    acceptedAt: at('accepted_at'),
    revokedAt: at('revoked_at'),
    createdAt: createdAt(),
  },
  (table) => [index('invitation_workspace_idx').on(table.workspaceId, table.createdAt)],
);

export const auditEvent = pgTable(
  'audit_event',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    actorId: text('actor_id'),
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    targetLabel: text('target_label').notNull().default(''),
    version: integer('version'),
    result: text('result').notNull().default('ok'),
    createdAt: createdAt(),
  },
  (table) => [index('audit_workspace_idx').on(table.workspaceId, table.createdAt, table.id)],
);

/* ---------- Flows ---------- */

export const workflow = pgTable(
  'workflow',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    summary: text('summary').notNull().default(''),
    category: text('category').notNull().default('Geral'),
    folder: text('folder').notNull().default(''),
    status: text('status').$type<'draft' | 'active' | 'paused' | 'archived'>().notNull().default('draft'),
    triggerKind: text('trigger_kind').$type<'manual' | 'webhook' | 'schedule' | ''>().notNull().default(''),
    activeVersionId: text('active_version_id'),
    templateSlug: text('template_slug'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: at('deleted_at'),
  },
  (table) => [index('workflow_list_idx').on(table.workspaceId, table.updatedAt, table.id)],
);

export const draft = pgTable('draft', {
  workflowId: text('workflow_id')
    .primaryKey()
    .references(() => workflow.id, { onDelete: 'cascade' }),
  workspaceId: workspaceId(),
  revision: integer('revision').notNull().default(1),
  document: json<FlowDocument>('document').notNull(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: updatedAt(),
});

export const workflowVersion = pgTable(
  'workflow_version',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflow.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId(),
    number: integer('number').notNull(),
    document: json<FlowDocument>('document').notNull(),
    checksum: text('checksum').notNull(),
    publishedBy: text('published_by').references(() => user.id, { onDelete: 'set null' }),
    publishedAt: at('published_at').notNull().defaultNow(),
  },
  (table) => [uniqueIndex('version_number_uq').on(table.workflowId, table.number)],
);

export interface ScheduleConfig {
  cron: string;
  timezone: string;
  missed: 'skip' | 'run_last';
  overlap: 'skip' | 'allow';
}

export const triggerBinding = pgTable(
  'trigger_binding',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflow.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId(),
    kind: text('kind').$type<'webhook' | 'schedule'>().notNull(),
    publicId: text('public_id').unique(),
    secretCiphertext: text('secret_ciphertext'),
    schedule: json<ScheduleConfig>('schedule'),
    active: boolean('active').notNull().default(false),
    nextRunAt: at('next_run_at'),
    /** Last nominal time already considered by the scheduler. */
    cursorAt: at('cursor_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('binding_workflow_uq').on(table.workflowId),
    index('binding_due_idx').on(table.active, table.nextRunAt),
  ],
);

export const triggerDelivery = pgTable(
  'trigger_delivery',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    bindingId: text('binding_id')
      .notNull()
      .references(() => triggerBinding.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    bodyHash: text('body_hash').notNull(),
    runId: text('run_id'),
    receivedAt: at('received_at').notNull().defaultNow(),
  },
  (table) => [uniqueIndex('delivery_event_uq').on(table.workspaceId, table.bindingId, table.eventId)],
);

export const scheduleOccurrence = pgTable(
  'schedule_occurrence',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    bindingId: text('binding_id')
      .notNull()
      .references(() => triggerBinding.id, { onDelete: 'cascade' }),
    nominalAt: at('nominal_at').notNull(),
    status: text('status').$type<'fired' | 'skipped_missed' | 'skipped_overlap'>().notNull(),
    runId: text('run_id'),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex('occurrence_uq').on(table.bindingId, table.nominalAt)],
);

export const template = pgTable('template', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  category: text('category').notNull(),
  document: json<FlowDocument>('document').notNull(),
  sampleInput: json<Record<string, unknown>>('sample_input').notNull(),
  expected: text('expected').notNull(),
  requirements: json<string[]>('requirements').notNull(),
  position: integer('position').notNull().default(0),
});

/* ---------- Connections ---------- */

export const connection = pgTable(
  'connection',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull(),
    authType: text('auth_type').$type<'none' | 'header' | 'bearer'>().notNull().default('none'),
    headerName: text('header_name'),
    publicHeaders: json<Record<string, string>>('public_headers').notNull(),
    supportsIdempotency: boolean('supports_idempotency').notNull().default(false),
    status: text('status').$type<'ready' | 'pending' | 'revoked'>().notNull().default('ready'),
    currentSecretId: text('current_secret_id'),
    isDemo: boolean('is_demo').notNull().default(false),
    lastTestedAt: at('last_tested_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('connection_key_uq').on(table.workspaceId, table.key)],
);

export const secretVersion = pgTable(
  'secret_version',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => connection.id, { onDelete: 'cascade' }),
    ciphertext: text('ciphertext').notNull(),
    keyId: text('key_id').notNull(),
    createdAt: createdAt(),
    revokedAt: at('revoked_at'),
  },
  (table) => [index('secret_connection_idx').on(table.connectionId, table.createdAt)],
);

/* ---------- Executions ---------- */

export interface ConnectionRef {
  connectionId: string;
  secretId: string | null;
}

export interface RunError {
  nodeId?: string;
  errorClass: string;
  message: string;
  httpStatus?: number;
  /** Set when the error path itself also failed. */
  handlerError?: { nodeId: string; message: string };
}

export const run = pgTable(
  'run',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflow.id, { onDelete: 'cascade' }),
    versionId: text('version_id'),
    versionNumber: integer('version_number'),
    /** Immutable copy of the document this run interprets. */
    snapshot: json<FlowDocument>('snapshot').notNull(),
    mode: text('mode').$type<'test' | 'live'>().notNull(),
    triggerKind: text('trigger_kind').$type<'manual' | 'webhook' | 'schedule'>().notNull(),
    status: text('status')
      .$type<
        | 'queued'
        | 'running'
        | 'waiting'
        | 'retry_scheduled'
        | 'cancel_requested'
        | 'cancelled'
        | 'succeeded'
        | 'completed_with_handling'
        | 'failed'
        | 'awaiting_confirmation'
      >()
      .notNull(),
    currentNodeId: text('current_node_id'),
    data: json<Record<string, unknown>>('data'),
    input: json<Record<string, unknown>>('input'),
    error: json<RunError>('error'),
    handled: boolean('handled').notNull().default(false),
    revision: integer('revision').notNull().default(0),
    seq: integer('seq').notNull().default(0),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: at('lease_expires_at'),
    queuedAt: at('queued_at').notNull(),
    startedAt: at('started_at'),
    finishedAt: at('finished_at'),
    queueMs: integer('queue_ms'),
    waitTotalMs: bigint('wait_total_ms', { mode: 'number' }).notNull().default(0),
    deadlineAt: at('deadline_at').notNull(),
    connectionRefs: json<Record<string, ConnectionRef>>('connection_refs').notNull(),
    cancelRequestedAt: at('cancel_requested_at'),
    originRunId: text('origin_run_id'),
    retryMode: text('retry_mode').$type<'resume' | 'rerun'>(),
    /** Run id that owns the effect keys; a resumed run keeps the original one. */
    effectScope: text('effect_scope').notNull(),
    intentKey: text('intent_key'),
    /** Correlates test runs of the local demo service. */
    demoScenario: text('demo_scenario'),
    payloadRemovedAt: at('payload_removed_at'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('run_list_idx').on(table.workspaceId, table.queuedAt, table.id),
    index('run_flow_idx').on(table.workflowId, table.queuedAt, table.id),
    index('run_status_idx').on(table.workspaceId, table.status, table.queuedAt),
    index('run_lease_idx').on(table.status, table.leaseExpiresAt),
    uniqueIndex('run_intent_uq').on(table.workspaceId, table.intentKey),
  ],
);

const runId = () =>
  text('run_id')
    .notNull()
    .references(() => run.id, { onDelete: 'cascade' });

export const stepRun = pgTable(
  'step_run',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    runId: runId(),
    nodeId: text('node_id').notNull(),
    nodeType: text('node_type').notNull(),
    label: text('label').notNull(),
    position: integer('position').notNull(),
    status: text('status')
      .$type<'pending' | 'running' | 'waiting' | 'succeeded' | 'skipped' | 'handled_failure' | 'failed' | 'cancelled' | 'uncertain'>()
      .notNull(),
    port: text('port'),
    input: json<Record<string, unknown>>('input'),
    output: json<unknown>('output'),
    detail: json<Record<string, unknown>>('detail'),
    error: json<RunError>('error'),
    attemptCount: integer('attempt_count').notNull().default(0),
    waitMs: bigint('wait_ms', { mode: 'number' }).notNull().default(0),
    startedAt: at('started_at'),
    finishedAt: at('finished_at'),
  },
  (table) => [uniqueIndex('step_node_uq').on(table.runId, table.nodeId)],
);

export const stepAttempt = pgTable(
  'step_attempt',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    runId: runId(),
    stepId: text('step_id')
      .notNull()
      .references(() => stepRun.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    number: integer('number').notNull(),
    startedAt: at('started_at').notNull(),
    finishedAt: at('finished_at'),
    durationMs: integer('duration_ms'),
    outcome: text('outcome').$type<'success' | 'retryable' | 'permanent' | 'uncertain' | 'running' | 'cancelled'>().notNull(),
    httpStatus: integer('http_status'),
    errorClass: text('error_class'),
    message: text('message'),
    nextAttemptAt: at('next_attempt_at'),
  },
  (table) => [uniqueIndex('attempt_number_uq').on(table.stepId, table.number)],
);

export const timer = pgTable(
  'timer',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    runId: runId(),
    nodeId: text('node_id').notNull(),
    kind: text('kind').$type<'wait' | 'retry'>().notNull(),
    dueAt: at('due_at').notNull(),
    status: text('status').$type<'pending' | 'fired' | 'cancelled'>().notNull().default('pending'),
    createdAt: createdAt(),
  },
  (table) => [index('timer_due_idx').on(table.status, table.dueAt)],
);

export const effect = pgTable(
  'effect',
  {
    /** One row per logical effect, independent of the attempt number. */
    key: text('key').primaryKey(),
    workspaceId: workspaceId(),
    runId: runId(),
    nodeId: text('node_id').notNull(),
    status: text('status').$type<'in_flight' | 'confirmed' | 'failed' | 'uncertain'>().notNull(),
    response: json<unknown>('response'),
    httpStatus: integer('http_status'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('effect_run_idx').on(table.runId)],
);

export const outputRecord = pgTable(
  'output_record',
  {
    id: text('id').primaryKey(),
    workspaceId: workspaceId(),
    workflowId: text('workflow_id').notNull(),
    runId: runId(),
    nodeId: text('node_id').notNull(),
    effectKey: text('effect_key').notNull(),
    list: text('list').notNull(),
    mode: text('mode').$type<'test' | 'live'>().notNull(),
    value: json<Record<string, unknown>>('value').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('record_effect_uq').on(table.effectKey),
    index('record_list_idx').on(table.workspaceId, table.list, table.mode, table.createdAt, table.id),
  ],
);

export const runEvent = pgTable(
  'run_event',
  {
    workspaceId: workspaceId(),
    runId: runId(),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    nodeId: text('node_id'),
    data: json<Record<string, unknown>>('data').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.seq] })],
);

export const outboxEntry = pgTable(
  'outbox_entry',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    workspaceId: workspaceId(),
    runId: runId(),
    /** Run revision at the time of writing; used as the queue job identity. */
    revision: integer('revision').notNull(),
    createdAt: createdAt(),
    publishedAt: at('published_at'),
  },
  (table) => [index('outbox_pending_idx').on(table.publishedAt, table.id)],
);

export const mailMessage = pgTable('mail_message', {
  id: text('id').primaryKey(),
  recipient: text('recipient').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  createdAt: createdAt(),
});

export const heartbeat = pgTable('heartbeat', {
  component: text('component').primaryKey(),
  instanceId: text('instance_id').notNull(),
  details: json<Record<string, unknown>>('details').notNull(),
  seenAt: at('seen_at').notNull(),
});
