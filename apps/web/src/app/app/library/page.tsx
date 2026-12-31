'use client';

import type { TemplateView } from '@flowforge/engine';
import { Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useCreateFlow } from '@/lib/flows';
import { query, usePaged } from '@/lib/paged';
import { useSession } from '@/lib/session';
import { FlowPreview } from '@/ui/FlowPreview';
import { JsonView } from '@/ui/JsonView';
import { Empty, ErrorState, Loading } from '@/ui/States';

const SEARCH_DELAY_MS = 250;

export default function LibraryPage() {
  const { can } = useSession();
  const { create, creating } = useCreateFlow();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const list = usePaged<TemplateView, { categories: string[] }>(query('/v1/templates', { search, category }));

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  return (
    <div className="page">
      <h1>Biblioteca de modelos</h1>
      <p className="muted">Cada modelo vira uma cópia sua, inativa e sem credenciais. Você edita, testa e só então publica.</p>
      <div className="row" role="search">
        <label className="field grow">
          <span className="small">Buscar</span>
          <input className="input" type="search" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <label className="field">
          <span className="small">Categoria</span>
          <select className="input" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">Todas</option>
            {(list.data?.categories ?? []).map((name) => (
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
        <Empty title="Nenhum modelo encontrado">
          <p>Mude a busca ou a categoria.</p>
        </Empty>
      ) : null}

      <ul className="routes">
        {list.items.map((template) => (
          <li key={template.slug} className="route">
            <div className="route-split">
              <div className="stack">
                <div className="row between">
                  <h2>{template.name}</h2>
                  <span className="badge">{template.category}</span>
                </div>
                <p>{template.description}</p>
                <details>
                  <summary>Entrada, resultado esperado e requisitos</summary>
                  <div className="stack">
                    <JsonView value={template.sampleInput} label="Entrada de exemplo" />
                    <p className="small">
                      <strong>Esperado: </strong>
                      {template.expected}
                    </p>
                    <p className="small">
                      <strong>Precisa de: </strong>
                      {template.requirements.length ? template.requirements.join('; ') : 'nada além do próprio FlowForge'}
                    </p>
                  </div>
                </details>
                {can('edit') ? (
                  <div className="row">
                    <button type="button" className="btn btn-primary" disabled={creating} onClick={() => void create({ templateSlug: template.slug })}>
                      <Copy size={16} aria-hidden="true" />
                      Usar modelo
                    </button>
                  </div>
                ) : null}
              </div>
              <FlowPreview document={template.document} />
            </div>
          </li>
        ))}
      </ul>
      {list.hasMore ? (
        <button type="button" className="btn" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
          Carregar mais
        </button>
      ) : null}
    </div>
  );
}
