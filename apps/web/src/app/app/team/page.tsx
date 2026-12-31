'use client';

import { ROLE_LABELS, ROLES, type AuditView, type InvitationView, type Member, type Role } from '@flowforge/engine';
import { useState, type FormEvent } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { query, usePaged } from '@/lib/paged';
import { useResource } from '@/lib/resource';
import { useSession } from '@/lib/session';
import { ErrorState, Loading } from '@/ui/States';
import { useToast } from '@/ui/Toasts';

const ROLE_HELP: Record<Role, string> = {
  owner: 'Gerencia equipe e conexões, e faz tudo o mais.',
  editor: 'Cria e testa fluxos.',
  operator: 'Publica, pausa e retoma.',
  viewer: 'Só lê.',
};
const INVITE_STATUS = { pending: 'Pendente', accepted: 'Aceito', revoked: 'Cancelado', expired: 'Vencido' } as const;
const ACTIONS: Record<string, string> = {
  'workflow.created': 'criou o fluxo',
  'workflow.published': 'publicou o fluxo',
  'workflow.paused': 'pausou o fluxo',
  'workflow.resumed': 'retomou o fluxo',
  'workflow.deactivated': 'desativou o fluxo',
  'workflow.archived': 'arquivou o fluxo',
  'workflow.unarchived': 'restaurou o fluxo',
  'workflow.deleted': 'excluiu o fluxo',
  'workflow.exported': 'exportou o fluxo',
  'connection.created': 'criou a conexão',
  'connection.rotated': 'trocou a credencial de',
  'connection.revoked': 'revogou a conexão',
  'connection.tested': 'testou a conexão',
  'member.invited': 'convidou como',
  'member.joined': 'entrou no workspace',
  'member.updated': 'mudou um papel para',
  'member.removed': 'removeu uma pessoa',
  'workspace.updated': 'alterou o workspace',
};

function Audit() {
  const list = usePaged<AuditView>(query('/v1/audit', {}));
  return (
    <section className="stack" aria-labelledby="auditoria">
      <h2 id="auditoria">Auditoria</h2>
      {list.loading ? <Loading /> : null}
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th scope="col">Quando</th>
              <th scope="col">Quem</th>
              <th scope="col">O quê</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((event) => (
              <tr key={event.id}>
                <td data-label="Quando">{formatDateTime(event.createdAt)}</td>
                <td data-label="Quem">{event.actorName}</td>
                <td data-label="O quê">
                  <span>
                    {ACTIONS[event.action] ?? event.action} {event.targetLabel}
                    {event.version ? ` (v${event.version})` : ''}
                  </span>
                </td>
                <td data-label="Resultado">{event.result === 'ok' ? 'ok' : event.result}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.hasMore ? (
        <button type="button" className="btn" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
          Carregar mais
        </button>
      ) : null}
    </section>
  );
}

export default function TeamPage() {
  const { can, me, refresh } = useSession();
  const toast = useToast();
  const manage = can('manage_team');
  const members = useResource<{ items: Member[] }>('/v1/members');
  const invitations = useResource<{ items: InvitationView[] }>(manage ? '/v1/invitations' : null);
  const [link, setLink] = useState('');

  const act = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toast(done);
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
    }
    members.reload();
    invitations.reload();
    await refresh();
  };
  const update = (member: Member, changes: Partial<Member>) => {
    const { role, canPublish, canUseCredentials } = { ...member, ...changes };
    return act(() => api(`/v1/members/${member.userId}`, { method: 'PATCH', body: { role, canPublish, canUseCredentials } }), 'Permissões salvas.');
  };

  const invite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await act(async () => {
      const created = await api<{ localLink?: string }>('/v1/invitations', {
        method: 'POST',
        body: {
          email: data.get('email'),
          role: data.get('role'),
          canPublish: data.get('canPublish') === 'on',
          canUseCredentials: data.get('canUseCredentials') === 'on',
        },
      });
      setLink(created.localLink ?? '');
      form.reset();
    }, 'Convite criado.');
  };

  return (
    <div className="page">
      <h1>Equipe</h1>
      {members.loading ? <Loading /> : null}
      {members.error && !members.data ? <ErrorState error={members.error} onRetry={members.reload} /> : null}
      <ul className="cards">
        {members.data?.items.map((member) => (
          <li key={member.userId} className="card stack">
            <div>
              <h2>{member.name}</h2>
              <p className="small muted">{member.email}</p>
            </div>
            {manage ? (
              <>
                <label className="field">
                  <span>Papel</span>
                  <select className="input" value={member.role} onChange={(event) => void update(member, { role: event.target.value as Role })}>
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </select>
                  <small>{ROLE_HELP[member.role]}</small>
                </label>
                <label className="check">
                  <input type="checkbox" checked={member.canPublish} onChange={(event) => void update(member, { canPublish: event.target.checked })} />
                  Pode publicar em produção
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={member.canUseCredentials}
                    onChange={(event) => void update(member, { canUseCredentials: event.target.checked })}
                  />
                  Pode usar credenciais (enviar dados para fora)
                </label>
                {member.userId !== me.user.id ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void act(() => api(`/v1/members/${member.userId}`, { method: 'DELETE' }), 'Acesso removido.')}
                  >
                    Remover acesso
                  </button>
                ) : null}
              </>
            ) : (
              <p>{ROLE_LABELS[member.role]}</p>
            )}
          </li>
        ))}
      </ul>

      {manage ? (
        <section className="card stack" aria-labelledby="convidar">
          <h2 id="convidar">Convidar</h2>
          <form className="stack" onSubmit={invite}>
            <div className="row">
              <label className="field grow">
                <span>E-mail</span>
                <input className="input" name="email" type="email" required />
              </label>
              <label className="field">
                <span>Papel</span>
                <select className="input" name="role" defaultValue="editor">
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="check">
              <input type="checkbox" name="canPublish" />
              Pode publicar em produção
            </label>
            <label className="check">
              <input type="checkbox" name="canUseCredentials" />
              Pode usar credenciais
            </label>
            <button type="submit" className="btn btn-primary">
              Criar convite
            </button>
          </form>
          {link ? (
            <p className="small" role="status">
              E-mail externo não está configurado. Entregue este link à pessoa convidada: <code>{link}</code>
            </p>
          ) : null}
          <ul className="stack">
            {invitations.data?.items.map((invitation) => (
              <li key={invitation.id} className="row between">
                <span>
                  {invitation.email}, {ROLE_LABELS[invitation.role]}, {INVITE_STATUS[invitation.status]} (até{' '}
                  {formatDateTime(invitation.expiresAt)})
                </span>
                {invitation.status === 'pending' ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void act(() => api(`/v1/invitations/${invitation.id}`, { method: 'DELETE' }), 'Convite cancelado.')}
                  >
                    Cancelar convite
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {can('manage_workspace') ? <Audit /> : null}
    </div>
  );
}
