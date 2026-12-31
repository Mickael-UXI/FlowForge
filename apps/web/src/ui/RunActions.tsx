'use client';

import type { RunDetail } from '@flowforge/engine';
import { Ban, RotateCw, StepForward } from 'lucide-react';
import { useState } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Modal } from './Modal';
import { useToast } from './Toasts';

interface Preview {
  resume: { nodeId: string; label: string } | null;
  rerunActions: { nodeId: string; label: string; type: string }[];
  mode: 'test' | 'live';
}

/** Cancel, resume from the failure, run again and confirm an uncertain write. */
export function RunActions({ run, onChanged, onNewRun }: { run: RunDetail; onChanged: () => void; onNewRun: (id: string) => void }) {
  const { can } = useSession();
  const toast = useToast();
  const [confirm, setConfirm] = useState<{ mode: 'resume' | 'rerun'; preview: Preview } | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = run.mode === 'test' ? can('test') || can('operate') : can('operate') || can('publish');
  if (!allowed) return null;

  const perform = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const ask = (mode: 'resume' | 'rerun') =>
    perform(async () => setConfirm({ mode, preview: await api<Preview>(`/v1/runs/${run.id}/retry-preview`) }));
  const retry = (mode: 'resume' | 'rerun') =>
    perform(async () => {
      const { runId } = await api<{ runId: string }>(`/v1/runs/${run.id}/retry`, { method: 'POST', body: { mode, confirm: true } });
      setConfirm(null);
      onNewRun(runId);
    });
  const resolve = (decision: 'applied' | 'resend') =>
    perform(async () => {
      await api(`/v1/runs/${run.id}/resolve`, { method: 'POST', body: { decision } });
      onChanged();
    });

  return (
    <div className="stack">
      {run.actions.resolve ? (
        <div className="notice tone-warning" role="alert">
          <div className="stack">
            <p>
              A chamada foi enviada, mas a resposta se perdeu. Verifique no sistema de destino antes de decidir. Reenviar pode repetir a
              operação.
            </p>
            <div className="row">
              <button type="button" className="btn" disabled={busy} onClick={() => void resolve('applied')}>
                Foi concluída: continuar sem reenviar
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void resolve('resend')}>
                Não foi: reenviar
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <div className="row">
        {run.actions.cancel ? (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await api(`/v1/runs/${run.id}/cancel`, { method: 'POST' });
                toast('Cancelamento solicitado. Nenhuma nova chamada será iniciada.', 'info');
                onChanged();
              })
            }
          >
            <Ban size={16} aria-hidden="true" />
            Cancelar execução
          </button>
        ) : null}
        {run.actions.resume ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void ask('resume')}>
            <StepForward size={16} aria-hidden="true" />
            Retomar da falha
          </button>
        ) : null}
        {run.actions.rerun ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void ask('rerun')}>
            <RotateCw size={16} aria-hidden="true" />
            Executar de novo
          </button>
        ) : null}
      </div>
      {confirm ? (
        <Modal title={confirm.mode === 'resume' ? 'Retomar da falha' : 'Executar de novo'} onClose={() => setConfirm(null)}>
          {confirm.mode === 'resume' ? (
            <p>
              Continua a partir de <strong>{confirm.preview.resume?.label ?? 'onde parou'}</strong>, usando os dados guardados. Efeitos já
              confirmados não são repetidos.
            </p>
          ) : (
            <div className="stack">
              <p>Começa do início com a mesma entrada e a mesma versão. Estas ações acontecem outra vez:</p>
              <ul className="steps">
                {confirm.preview.rerunActions.map((action) => (
                  <li key={action.nodeId}>{action.label}</li>
                ))}
              </ul>
              {confirm.preview.rerunActions.length === 0 ? <p className="muted">Este fluxo não tem ações externas.</p> : null}
            </div>
          )}
          <p className="small muted">
            {confirm.preview.mode === 'live' ? 'Execução publicada: as chamadas usam as conexões reais.' : 'Execução de teste.'}
          </p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void retry(confirm.mode)}>
            Confirmar
          </button>
        </Modal>
      ) : null}
    </div>
  );
}
