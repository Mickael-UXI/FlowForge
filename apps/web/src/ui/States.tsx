import { AlertTriangle, Inbox, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ApiFailure } from '@/lib/api';

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div className="state" role="status">
      <LoaderCircle className="spin" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiFailure; onRetry?: () => void }) {
  return (
    <div className="state" role="alert">
      <AlertTriangle aria-hidden="true" />
      <h2>Não foi possível carregar</h2>
      <p>{error.message}</p>
      {error.correlationId ? <p className="small mono">correlação {error.correlationId}</p> : null}
      {onRetry ? (
        <button type="button" className="btn" onClick={onRetry}>
          Tentar de novo
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state">
      <Inbox aria-hidden="true" />
      <h2>{title}</h2>
      {children}
    </div>
  );
}
