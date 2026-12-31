/** Response shapes of the HTTP API, shared with the web client. */
import type { Comparison } from './compare';
import type { ValidationReport } from './graph';
import type { Role } from './permissions';
import type { FlowStatus, RunMode, RunStatus, StepStatus, TriggerKind } from './status';
import type { FlowDocument } from './types';

export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
  correlationId?: string;
}

export interface WorkspaceMembership {
  id: string;
  name: string;
  role: Role;
  canPublish: boolean;
  canUseCredentials: boolean;
  timezone: string;
  maskedKeys: string[];
  retentionDays: number;
  demoDismissed: boolean;
}

export interface Me {
  user: { id: string; name: string; email: string };
  workspaces: WorkspaceMembership[];
  demo: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface FlowSummary {
  id: string;
  name: string;
  summary: string;
  category: string;
  folder: string;
  status: FlowStatus;
  triggerKind: TriggerKind | '';
  activeVersion: number | null;
  revision: number;
  updatedAt: string;
}

export interface TriggerInfo {
  kind: 'webhook' | 'schedule';
  active: boolean;
  webhookUrl: string | null;
  schedule: { cron: string; timezone: string; missed: 'skip' | 'run_last'; overlap: 'skip' | 'allow'; description: string } | null;
  nextRunAt: string | null;
}

export interface FlowDetail extends FlowSummary {
  draft: { revision: number; document: FlowDocument; updatedAt: string };
  trigger: TriggerInfo | null;
  /** True when the draft differs from the published version. */
  unpublishedChanges: boolean;
}

export interface VersionSummary {
  number: number;
  publishedAt: string;
  publishedBy: string | null;
  active: boolean;
  blocks: number;
}

export interface PublishResponse {
  number: number;
  webhook?: { publicId: string; url: string; secret?: string };
}

export interface RunSummary {
  id: string;
  workflowId: string;
  workflowName: string;
  mode: RunMode;
  triggerKind: TriggerKind;
  status: RunStatus;
  versionNumber: number | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  queueMs: number | null;
  durationMs: number | null;
  waitTotalMs: number;
  stoppedAt: string | null;
  errorMessage: string | null;
  originRunId: string | null;
  retryMode: 'resume' | 'rerun' | null;
}

export interface AttemptView {
  number: number;
  outcome: 'running' | 'success' | 'retryable' | 'permanent' | 'uncertain' | 'cancelled';
  httpStatus: number | null;
  errorClass: string | null;
  message: string | null;
  startedAt: string;
  durationMs: number | null;
  nextAttemptAt: string | null;
}

export interface StepView {
  nodeId: string;
  nodeType: string;
  label: string;
  status: StepStatus;
  port: string | null;
  input: unknown;
  output: unknown;
  detail: Record<string, unknown> | null;
  error: { message: string; errorClass: string; httpStatus?: number } | null;
  waitMs: number;
  startedAt: string | null;
  finishedAt: string | null;
  attempts: AttemptView[];
}

export interface RecordView {
  id: string;
  list: string;
  mode: RunMode;
  runId: string;
  workflowId: string;
  value: Record<string, unknown>;
  createdAt: string;
}

export interface RunDetail extends RunSummary {
  /** Identifier of the signed event that started the run, if any. */
  eventId: string | null;
  document: FlowDocument;
  input: unknown;
  error: { nodeId?: string; errorClass: string; message: string; httpStatus?: number; handlerError?: { nodeId: string; message: string } } | null;
  steps: StepView[];
  records: RecordView[];
  lastSeq: number;
  payloadRemoved: boolean;
  actions: { cancel: boolean; resume: boolean; rerun: boolean; resolve: boolean };
}

export interface RunEventView {
  seq: number;
  type: string;
  nodeId: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface TemplateView {
  slug: string;
  name: string;
  description: string;
  category: string;
  requirements: string[];
  expected: string;
  sampleInput: Record<string, unknown>;
  document: FlowDocument;
}

export interface ConnectionSummary {
  id: string;
  key: string;
  name: string;
  baseUrl: string;
  authType: 'none' | 'header' | 'bearer';
  headerName: string | null;
  publicHeaders: Record<string, string>;
  supportsIdempotency: boolean;
  status: 'ready' | 'pending' | 'revoked';
  isDemo: boolean;
  secretChangedAt: string | null;
  lastTestedAt: string | null;
}

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  canPublish: boolean;
  canUseCredentials: boolean;
}

export interface InvitationView {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
}

export interface AuditView {
  id: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  version: number | null;
  result: string;
  createdAt: string;
}

export interface ModeMetrics {
  runs: number;
  failed: number;
  handled: number;
  recoveredByRetry: number;
  medianDurationMs: number | null;
  medianQueueMs: number | null;
  attemptsByConnection: { connection: string; attempts: number; failures: number }[];
}

export interface Dashboard {
  flows: number;
  activeFlows: number;
  recentRuns: RunSummary[];
  attention: RunSummary[];
  continueEditing: FlowSummary[];
  nextSchedule: { workflowId: string; name: string; nextRunAt: string; description: string } | null;
  metrics: { days: number; test: ModeMetrics; live: ModeMetrics };
}

export interface SystemStatus {
  database: boolean;
  queue: { waiting: number; active: number; failed: number } | null;
  components: { name: string; seenAt: string | null; healthy: boolean }[];
}

export interface CompareResponse {
  left: RunSummary;
  right: RunSummary;
  comparison: Comparison;
  inputs: { left: unknown; right: unknown };
  records: { left: RecordView[]; right: RecordView[] };
}

export interface ValidateResponse extends ValidationReport {
  checksum: string;
}
