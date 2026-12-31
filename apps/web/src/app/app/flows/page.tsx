'use client';

import { FLOW_STATUS_LABELS, TRIGGER_LABELS, type FlowSummary } from '@flowforge/engine';
import { Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { useCreateFlow } from '@/lib/flows';
import { formatShort } from '@/lib/format';
import { query, usePaged } from '@/lib/paged';
import { useSession } from '@/lib/session';
import { Modal } from '@/ui/Modal';
import { Empty, ErrorState, Loading } from '@/ui/States';
import { FlowBadge } from '@/ui/Status';
import { useToast } from '@/ui/Toasts';

const SEARCH_DELAY_MS = 250;
const MAX_IMPORT_BYTES = 256 * 1024;

type Dialog = { kind: 'rename'; flow: FlowSummary } | { kind: 'delete'; flow: FlowSummary };
interface Impact {
  name: string;
  active: boolean;
  versions: number;
  runs: number;
  records: number;
}

function DeleteDialog({ flow, onClose, onDone }: { flow: FlowSummary; onClose: () => void; onDone: () => void }) {
  const { workspace } = useSession();
  const toast = useToast();
  const [impact, setImpact] = useState<Impact | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api<Impact>(`/v1/workflows/${flow.id}/impact`).then(setImpact, (failure: ApiFailure) => setError(failure.message));
  }, [flow.id]);

  const remove = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await api(`/v1/workflows/${flow.id}`, { method: 'DELETE', body: { confirmName: name } });
      toast('Fluxo excluído.');
      onDone();
    } catch (failure) {
      setError((failure as ApiFailure).message);
    }
  };

  return (
    <Modal title="Excluir de forma definitiva" onClose={onClose}>
      {impact ? (
        <form className="stack" onSubmit={remove}>
          <p>
            Isto apaga o rascunho, {impact.versions} versão(ões) publicada(s), {impact.runs} execução(ões) e {impact.records} registro(s) deste
            fluxo. Não dá para desfazer. A auditoria guarda quem excluiu e quando. Para só tirar da lista, use Arquivar.
          </p>
          <p className="small muted">Retenção dos dados de execução neste workspace: {workspace.retentionDays} dias.</p>
          {impact.active ? <p className="error-text">O fluxo está ativo. Desative-o antes de excluir.</p> : null}
          <label className="field">
            <span>
              Digite <strong>{impact.name}</strong> para confirmar
            </span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
          </label>
          {error ? (
            <p className="error-text" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn-danger" disabled={impact.active || name !== impact.name}>
            Excluir definitivamente
          </button>
        </form>
      ) : (
        <p role="status">{error || 'Calculando o que será apagado…'}</p>
      )}
    </Modal>
  );
}

export default function FlowsPage() {
  const { can } = useSession();
  const toast = useToast();
  const { create, creating } = useCreateFlow();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [trigger, setTrigger] = useState('');
  const [folder, setFolder] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const list = usePaged<FlowSummary, { folders: string[] }>(query('/v1/workflows', { search, status, trigger, folder }));
  const editable = can('edit');
  const operate = can('operate') || can('publish');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const act = async (run: () => Promise<unknown>, done: string) => {
    try {
      await run();
      toast(done);
      list.reload();
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
    }
  };
  const post = (flow: FlowSummary, action: string, done: string) =>
    act(() => api(`/v1/workflows/${flow.id}/${action}`, { method: 'POST' }), done);

  const importFile = async (selected: File) => {
    if (selected.size > MAX_IMPORT_BYTES) return toast('Arquivo grande demais para um fluxo.', 'error');
    let document: unknown;
    try {
      document = JSON.parse(await selected.text());
    } catch {
      return toast('O arquivo não é um JSON válido.', 'error');
    }
    await act(() => api('/v1/workflows/import', { method: 'POST', body: { document } }), 'Fluxo importado como rascunho. Nada foi ativado.');
  };

  const rename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (dialog?.kind !== 'rename') return;
    const data = new FormData(event.currentTarget);
    await act(
      () => api(`/v1/workflows/${dialog.flow.id}`, { method: 'PATCH', body: { name: data.get('name'), folder: data.get('folder') } }),
      'Alterações salvas.',
    );
    setDialog(null);
  };

  return (
    <div className="page">
      <div className="row between">
        <h1>Fluxos</h1>
        {editable ? (
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={creating} onClick={() => void create({ name: 'Novo fluxo' })}>
              <Plus size={18} aria-hidden="true" />
              Novo fluxo
            </button>
            <button type="button" className="btn" onClick={() => file.current?.click()}>
              <Upload size={18} aria-hidden="true" />
              Importar
            </button>
            <input
              ref={file}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                const selected = event.target.files?.[0];
                event.target.value = '';
                if (selected) void importFile(selected);
              }}
            />
          </div>
        ) : null}
      </div>

      <div className="row" role="search">
        <label className="field grow">
          <span className="small">Buscar por nome</span>
          <input className="input" type="search" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <label className="field">
          <span className="small">Estado</span>
          <select className="input" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Todos menos arquivados</option>
            {Object.entries(FLOW_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="small">Gatilho</span>
          <select className="input" value={trigger} onChange={(event) => setTrigger(event.target.value)}>
            <option value="">Todos</option>
            {Object.entries(TRIGGER_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="small">Pasta</span>
          <select className="input" value={folder} onChange={(event) => setFolder(event.target.value)}>
            <option value="">Todas</option>
            {(list.data?.folders ?? []).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.loading ? <Loading /> : null}
      {list.data && !list.items.length ? (
        <Empty title={search || status || trigger || folder ? 'Nenhum fluxo com esses filtros' : 'Nenhum fluxo ainda'}>
          <p>
            Comece em branco ou copie um <Link href="/app/library">modelo pronto</Link>.
          </p>
        </Empty>
      ) : null}

      <ul className="routes">
        {list.items.map((flow) => (
          <li key={flow.id} className={`route is-${flow.status}`}>
            <div className="row between">
              <h2>
                <Link href={`/app/flows/${flow.id}`}>{flow.name}</Link>
              </h2>
              <FlowBadge status={flow.status} />
            </div>
            <p className="small muted">
              {flow.triggerKind ? TRIGGER_LABELS[flow.triggerKind] : 'Sem gatilho'}
              {flow.activeVersion ? `, versão ${flow.activeVersion} publicada` : ', nunca publicado'}
              {flow.folder ? `, pasta ${flow.folder}` : ''}. Alterado em {formatShort(flow.updatedAt)}.
            </p>
            {flow.summary ? <p className="small">{flow.summary}</p> : null}
            <div className="row">
              {editable ? (
                <>
                  <button type="button" className="btn" onClick={() => setDialog({ kind: 'rename', flow })}>
                    Renomear
                  </button>
                  <button type="button" className="btn" onClick={() => void post(flow, 'duplicate', 'Cópia criada como rascunho.')}>
                    Duplicar
                  </button>
                </>
              ) : null}
              {operate && flow.status === 'active' ? (
                <button type="button" className="btn" onClick={() => void post(flow, 'pause', 'Fluxo pausado. Novas entradas não iniciam execuções.')}>
                  Pausar
                </button>
              ) : null}
              {operate && flow.status === 'paused' ? (
                <button type="button" className="btn" onClick={() => void post(flow, 'resume', 'Fluxo retomado.')}>
                  Retomar
                </button>
              ) : null}
              {operate && (flow.status === 'active' || flow.status === 'paused') ? (
                <button type="button" className="btn" onClick={() => void post(flow, 'deactivate', 'Fluxo desativado.')}>
                  Desativar
                </button>
              ) : null}
              {editable && flow.status === 'archived' ? (
                <button type="button" className="btn" onClick={() => void post(flow, 'unarchive', 'Fluxo restaurado como rascunho.')}>
                  Restaurar
                </button>
              ) : null}
              {editable && flow.status !== 'archived' ? (
                <button type="button" className="btn" onClick={() => void post(flow, 'archive', 'Fluxo arquivado. Restaure quando quiser.')}>
                  Arquivar
                </button>
              ) : null}
              {editable ? (
                <button type="button" className="btn btn-danger" onClick={() => setDialog({ kind: 'delete', flow })}>
                  Excluir
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {list.hasMore ? (
        <button type="button" className="btn" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
          Carregar mais
        </button>
      ) : null}

      {dialog?.kind === 'rename' ? (
        <Modal title="Renomear e organizar" onClose={() => setDialog(null)}>
          <form className="stack" onSubmit={rename}>
            <label className="field">
              <span>Nome</span>
              <input className="input" name="name" defaultValue={dialog.flow.name} required maxLength={120} />
            </label>
            <label className="field">
              <span>Pasta</span>
              <input className="input" name="folder" defaultValue={dialog.flow.folder} maxLength={60} />
              <small>Deixe em branco para nenhuma.</small>
            </label>
            <button type="submit" className="btn btn-primary">
              Salvar
            </button>
          </form>
        </Modal>
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteDialog
          flow={dialog.flow}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            list.reload();
          }}
        />
      ) : null}
    </div>
  );
}
