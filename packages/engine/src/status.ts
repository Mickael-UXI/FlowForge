export const FLOW_STATUS_LABELS = {
  draft: 'Rascunho',
  active: 'Ativo',
  paused: 'Pausado',
  archived: 'Arquivado',
} as const;
export type FlowStatus = keyof typeof FLOW_STATUS_LABELS;

export const RUN_STATUS_LABELS = {
  queued: 'Na fila',
  running: 'Executando',
  waiting: 'Em espera',
  retry_scheduled: 'Nova tentativa agendada',
  cancel_requested: 'Cancelamento solicitado',
  cancelled: 'Cancelada',
  succeeded: 'Concluída',
  completed_with_handling: 'Concluída com tratamento',
  failed: 'Falha',
  awaiting_confirmation: 'Aguardando conferência',
} as const;
export type RunStatus = keyof typeof RUN_STATUS_LABELS;

export const TERMINAL_RUN_STATUSES: RunStatus[] = ['cancelled', 'succeeded', 'completed_with_handling', 'failed'];
export const isTerminal = (status: RunStatus): boolean => TERMINAL_RUN_STATUSES.includes(status);

export const STEP_STATUS_LABELS = {
  pending: 'Pendente',
  running: 'Executando',
  waiting: 'Aguardando',
  succeeded: 'Concluída',
  skipped: 'Ignorada',
  handled_failure: 'Falha tratada',
  failed: 'Falha definitiva',
  cancelled: 'Cancelada',
  uncertain: 'Efeito incerto',
} as const;
export type StepStatus = keyof typeof STEP_STATUS_LABELS;

export const TRIGGER_LABELS = { manual: 'Manual', webhook: 'Evento', schedule: 'Agendamento' } as const;
export type TriggerKind = keyof typeof TRIGGER_LABELS;

export const MODE_LABELS = { test: 'Teste', live: 'Publicada' } as const;
export type RunMode = keyof typeof MODE_LABELS;
