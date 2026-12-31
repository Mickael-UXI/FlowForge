'use client';

import { useState, type FormEvent } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ThemeToggle } from '@/ui/ThemeToggle';
import { useToast } from '@/ui/Toasts';

export default function SettingsPage() {
  const { workspace, can, refresh, switchWorkspace } = useSession();
  const toast = useToast();
  const manage = can('manage_workspace');
  const [zones] = useState(() => Intl.supportedValuesOf('timeZone'));

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await api('/v1/workspace', {
        method: 'PATCH',
        body: {
          name: data.get('name'),
          timezone: data.get('timezone'),
          maskedKeys: String(data.get('maskedKeys') ?? '')
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
          retentionDays: Number(data.get('retentionDays')),
        },
      });
      await refresh();
      toast('Configurações salvas.');
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
    }
  };

  const createWorkspace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const { id } = await api<{ id: string }>('/v1/workspaces', { method: 'POST', body: { name: new FormData(event.currentTarget).get('name') } });
      await refresh();
      switchWorkspace(id);
      toast('Workspace criado.');
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
    }
  };

  return (
    <div className="page">
      <h1>Configurações</h1>
      <form className="card stack" onSubmit={save}>
        <h2>Workspace</h2>
        <fieldset className="stack" disabled={!manage} style={{ border: 0 }}>
          <label className="field">
            <span>Nome</span>
            <input className="input" name="name" defaultValue={workspace.name} required maxLength={60} />
          </label>
          <label className="field">
            <span>Fuso horário de exibição</span>
            <select className="input" name="timezone" defaultValue={workspace.timezone}>
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Campos mascarados nos históricos</span>
            <input className="input mono" name="maskedKeys" defaultValue={workspace.maskedKeys.join(', ')} />
            <small>Nomes separados por vírgula, além dos já protegidos (senha, token, chave, cartão, CPF, e-mail e telefone).</small>
          </label>
          <label className="field">
            <span>Retenção de dados de execução (dias)</span>
            <input className="input" name="retentionDays" type="number" min={1} max={365} defaultValue={workspace.retentionDays} required />
            <small>Depois desse prazo as entradas e saídas são removidas. Estados, tempos e tentativas permanecem.</small>
          </label>
          {manage ? (
            <button type="submit" className="btn btn-primary">
              Salvar
            </button>
          ) : (
            <p className="muted">Somente o proprietário altera estas opções.</p>
          )}
        </fieldset>
      </form>
      <section className="card stack">
        <h2>Aparência</h2>
        <ThemeToggle className="btn" />
      </section>
      <form className="card stack" onSubmit={createWorkspace}>
        <h2>Novo workspace</h2>
        <label className="field">
          <span>Nome</span>
          <input className="input" name="name" required maxLength={60} />
        </label>
        <button type="submit" className="btn">
          Criar workspace
        </button>
      </form>
    </div>
  );
}
