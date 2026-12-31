'use client';

import type { ConnectionSummary } from '@flowforge/engine';
import { KeyRound, Plug, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { useSession } from '@/lib/session';
import { Modal } from '@/ui/Modal';
import { Empty, ErrorState, Loading } from '@/ui/States';
import { Tag } from '@/ui/Status';
import { useToast } from '@/ui/Toasts';

const STATUS = {
  ready: { tone: 'success', label: 'Pronta' },
  pending: { tone: 'warning', label: 'Configuração pendente' },
  revoked: { tone: 'error', label: 'Revogada' },
} as const;
const AUTH = { none: 'Sem autenticação', header: 'Chave em cabeçalho', bearer: 'Bearer' } as const;

type Dialog = { kind: 'create' } | { kind: 'rotate' | 'test' | 'revoke'; connection: ConnectionSummary };

function CreateForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [authType, setAuthType] = useState<ConnectionSummary['authType']>('bearer');
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    try {
      await api('/v1/connections', {
        method: 'POST',
        body: {
          key: text('key'),
          name: text('name'),
          baseUrl: text('baseUrl'),
          authType,
          ...(authType === 'header' ? { headerName: text('headerName') } : {}),
          ...(authType !== 'none' && text('secret') ? { secret: text('secret') } : {}),
          supportsIdempotency: data.get('idempotency') === 'on',
        },
      });
      toast('Conexão criada.');
      onDone();
    } catch (failure) {
      setError((failure as ApiFailure).message);
    }
  };
  return (
    <form className="stack" onSubmit={submit} autoComplete="off">
      <label className="field">
        <span>Nome</span>
        <input className="input" name="name" required maxLength={80} />
      </label>
      <label className="field">
        <span>Chave usada nos blocos</span>
        <input className="input mono" name="key" required maxLength={40} pattern="[a-z0-9-]+" />
        <small>Letras minúsculas, números e hífen. Os fluxos exportados levam só esta chave.</small>
      </label>
      <label className="field">
        <span>Endereço base</span>
        <input className="input mono" name="baseUrl" required placeholder="https://api.exemplo.com/v1" />
        <small>Somente HTTPS público. Endereços internos são recusados.</small>
      </label>
      <label className="field">
        <span>Autenticação</span>
        <select className="input" value={authType} onChange={(event) => setAuthType(event.target.value as ConnectionSummary['authType'])}>
          {Object.entries(AUTH).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {authType === 'header' ? (
        <label className="field">
          <span>Nome do cabeçalho</span>
          <input className="input mono" name="headerName" required placeholder="X-Api-Key" />
        </label>
      ) : null}
      {authType !== 'none' ? (
        <label className="field">
          <span>Credencial</span>
          <input className="input mono" name="secret" type="password" autoComplete="new-password" />
          <small>Guardada cifrada e nunca mostrada de novo. Deixe em branco para configurar depois.</small>
        </label>
      ) : null}
      <label className="check">
        <input type="checkbox" name="idempotency" />A API aceita o cabeçalho Idempotency-Key (permite repetir escritas com segurança)
      </label>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary">
        Criar conexão
      </button>
    </form>
  );
}

function RotateForm({ connection, onDone }: { connection: ConnectionSummary; onDone: () => void }) {
  const toast = useToast();
  const [error, setError] = useState('');
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const secret = String(new FormData(event.currentTarget).get('secret') ?? '');
        api(`/v1/connections/${connection.key}/rotate`, { method: 'POST', body: { secret } }).then(
          () => {
            toast('Credencial substituída. Novas execuções usam a nova.');
            onDone();
          },
          (failure: ApiFailure) => setError(failure.message),
        );
      }}
    >
      <label className="field">
        <span>Nova credencial para {connection.name}</span>
        <input className="input mono" name="secret" type="password" autoComplete="new-password" required />
      </label>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary">
        Substituir
      </button>
    </form>
  );
}

function TestForm({ connection }: { connection: ConnectionSummary }) {
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const path = String(new FormData(event.currentTarget).get('path') ?? '');
        setBusy(true);
        api<{ reached: boolean; status?: number; message?: string; durationMs: number }>(`/v1/connections/${connection.key}/test`, {
          method: 'POST',
          body: { path, confirm: true },
        })
          .then(
            (response) =>
              setResult(response.reached ? `A API respondeu ${response.status} em ${response.durationMs} ms.` : `Sem resposta: ${response.message}`),
            (failure: ApiFailure) => setResult(failure.message),
          )
          .finally(() => setBusy(false));
      }}
    >
      <label className="field">
        <span>Caminho de leitura</span>
        <input className="input mono" name="path" defaultValue={connection.isDemo ? '/status' : '/'} required pattern="/.*" />
      </label>
      <p className="small muted">
        Envia uma requisição GET real para <code>{connection.baseUrl}</code> com a credencial salva. Nada é escrito.
      </p>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? 'Enviando…' : 'Confirmar e testar'}
      </button>
      <p role="status">{result}</p>
    </form>
  );
}

export default function ConnectionsPage() {
  const { can } = useSession();
  const toast = useToast();
  const { data, error, loading, reload } = useResource<{ items: ConnectionSummary[] }>('/v1/connections');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const manage = can('manage_connections');
  const done = () => {
    setDialog(null);
    reload();
  };

  return (
    <div className="page">
      <div className="row between">
        <h1>Conexões</h1>
        {manage ? (
          <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: 'create' })}>
            <Plus size={18} aria-hidden="true" />
            Nova conexão
          </button>
        ) : null}
      </div>
      <p className="muted">Credenciais ficam cifradas no servidor. Aqui aparecem só nome, tipo, estado e datas.</p>
      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}
      {loading ? <Loading /> : null}
      {data && !data.items.length ? (
        <Empty title="Nenhuma conexão">
          <p>Crie uma conexão para usar o bloco "Chamar uma API".</p>
        </Empty>
      ) : null}
      <ul className="cards">
        {data?.items.map((connection) => (
          <li key={connection.id} className="card stack">
            <div className="row between">
              <h2 className="row">
                <Plug size={18} aria-hidden="true" />
                {connection.name}
              </h2>
              <Tag tone={STATUS[connection.status].tone} label={STATUS[connection.status].label} />
            </div>
            <p className="small">
              Chave <code>{connection.key}</code>
              <br />
              <code>{connection.baseUrl}</code>
              <br />
              {AUTH[connection.authType]}
              {connection.headerName ? ` (${connection.headerName})` : ''}
              {connection.isDemo ? '. API local de demonstração, com dados sintéticos.' : ''}
            </p>
            <p className="small muted">
              Credencial alterada: {formatDateTime(connection.secretChangedAt)}. Último teste: {formatDateTime(connection.lastTestedAt)}.
            </p>
            <div className="row">
              {can('test') && connection.status === 'ready' ? (
                <button type="button" className="btn" onClick={() => setDialog({ kind: 'test', connection })}>
                  Testar leitura
                </button>
              ) : null}
              {manage && connection.authType !== 'none' ? (
                <button type="button" className="btn" onClick={() => setDialog({ kind: 'rotate', connection })}>
                  <KeyRound size={16} aria-hidden="true" />
                  Trocar credencial
                </button>
              ) : null}
              {manage && connection.status !== 'revoked' ? (
                <button type="button" className="btn btn-danger" onClick={() => setDialog({ kind: 'revoke', connection })}>
                  Revogar
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      {dialog?.kind === 'create' ? (
        <Modal title="Nova conexão" onClose={() => setDialog(null)}>
          <CreateForm onDone={done} />
        </Modal>
      ) : null}
      {dialog?.kind === 'rotate' ? (
        <Modal title="Trocar credencial" onClose={() => setDialog(null)}>
          <RotateForm connection={dialog.connection} onDone={done} />
        </Modal>
      ) : null}
      {dialog?.kind === 'test' ? (
        <Modal title={`Testar ${dialog.connection.name}`} onClose={done}>
          <TestForm connection={dialog.connection} />
        </Modal>
      ) : null}
      {dialog?.kind === 'revoke' ? (
        <Modal title="Revogar conexão" onClose={() => setDialog(null)}>
          <p>
            Fluxos que usam <code>{dialog.connection.key}</code> deixam de chamar esta API, inclusive execuções já na fila.
          </p>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() =>
              api(`/v1/connections/${dialog.connection.key}/revoke`, { method: 'POST' }).then(
                () => {
                  toast('Conexão revogada.');
                  done();
                },
                (failure: ApiFailure) => toast(failure.message, 'error'),
              )
            }
          >
            Revogar agora
          </button>
        </Modal>
      ) : null}
    </div>
  );
}
