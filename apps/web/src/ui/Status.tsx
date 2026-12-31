import { FLOW_STATUS_LABELS, MODE_LABELS, RUN_STATUS_LABELS, STEP_STATUS_LABELS, type FlowStatus, type RunMode, type RunStatus, type StepStatus } from '@flowforge/engine';
import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CirclePause,
  CircleSlash,
  Clock,
  LoaderCircle,
  RotateCw,
  ShieldCheck,
  SkipForward,
  Archive,
  FlaskConical,
  Radio,
  PencilLine,
  type LucideIcon,
} from 'lucide-react';

type Tone = 'success' | 'waiting' | 'error' | 'warning' | 'inactive' | 'running';

const RUN: Record<RunStatus, [Tone, LucideIcon]> = {
  queued: ['waiting', Clock],
  running: ['running', LoaderCircle],
  waiting: ['waiting', CirclePause],
  retry_scheduled: ['warning', RotateCw],
  cancel_requested: ['warning', Ban],
  cancelled: ['inactive', Ban],
  succeeded: ['success', CircleCheck],
  completed_with_handling: ['warning', ShieldCheck],
  failed: ['error', CircleAlert],
  awaiting_confirmation: ['warning', CircleHelp],
};

const STEP: Record<StepStatus, [Tone, LucideIcon]> = {
  pending: ['inactive', CircleDashed],
  running: ['running', LoaderCircle],
  waiting: ['waiting', CirclePause],
  succeeded: ['success', CircleCheck],
  failed: ['error', CircleAlert],
  handled_failure: ['warning', ShieldCheck],
  skipped: ['inactive', SkipForward],
  cancelled: ['inactive', Ban],
  uncertain: ['warning', CircleHelp],
};

const FLOW: Record<FlowStatus, [Tone, LucideIcon]> = {
  draft: ['inactive', PencilLine],
  active: ['success', CircleCheck],
  paused: ['waiting', CirclePause],
  archived: ['inactive', Archive],
};

function Badge({ tone, icon: Icon, label }: { tone: Tone; icon: LucideIcon; label: string }) {
  return (
    <span className={`badge tone-${tone}`}>
      <Icon size={13} aria-hidden="true" className={tone === 'running' ? 'spin' : undefined} />
      {label}
    </span>
  );
}

export function RunBadge({ status }: { status: RunStatus }) {
  const [tone, icon] = RUN[status];
  return <Badge tone={tone} icon={icon} label={RUN_STATUS_LABELS[status]} />;
}
export function StepBadge({ status }: { status: StepStatus }) {
  const [tone, icon] = STEP[status];
  return <Badge tone={tone} icon={icon} label={STEP_STATUS_LABELS[status]} />;
}
export function FlowBadge({ status }: { status: FlowStatus }) {
  const [tone, icon] = FLOW[status];
  return <Badge tone={tone} icon={icon} label={FLOW_STATUS_LABELS[status]} />;
}
export function ModeBadge({ mode }: { mode: RunMode }) {
  return mode === 'test' ? (
    <Badge tone="warning" icon={FlaskConical} label={MODE_LABELS.test} />
  ) : (
    <Badge tone="running" icon={Radio} label={MODE_LABELS.live} />
  );
}
export function Tag({ tone, label }: { tone: Tone; label: string }) {
  return <Badge tone={tone} icon={CircleSlash} label={label} />;
}
