'use client';

import { MODE_LABELS, type RecordView, type RunMode } from '@flowforge/engine';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/lib/format';
import { query, usePaged } from '@/lib/paged';
import { JsonView } from '@/ui/JsonView';
import { Empty, ErrorState, Loading } from '@/ui/States';
import { ModeBadge } from '@/ui/Status';

export default function RecordsPage() {
  const [mode, setMode] = useState<RunMode | ''>('');
  const [selected, setSelected] = useState('');
  const list = usePaged<RecordView, { lists: { list: string; mode: RunMode; total: number }[] }>(query('/v1/records', { mode, list: selected }));
  const names = [...new Set((list.data?.lists ?? []).map((item) => item.list))];

  return (
    <div className="page">
      <h1>Registros</h1>
      <p className="muted">O que os blocos "Guardar registro" salvaram. Testes e execuções publicadas ficam separados.</p>
      <div className="row">
        <label className="field">
          <span className="small">Lista</span>
          <select className="input" value={selected} onChange={(event) => setSelected(event.target.value)}>
            <option value="">Todas</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="small">Ambiente</span>
          <select className="input" value={mode} onChange={(event) => setMode(event.target.value as RunMode | '')}>
            <option value="">Todos</option>
            {Object.entries(MODE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {list.data?.lists.length ? (
        <ul className="row">
          {list.data.lists.map((item) => (
            <li key={`${item.list}-${item.mode}`} className="badge">
              {item.list} ({MODE_LABELS[item.mode]}): {item.total}
            </li>
          ))}
        </ul>
      ) : null}
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.loading ? <Loading /> : null}
      {list.data && !list.items.length ? (
        <Empty title="Nenhum registro">
          <p>Execute um fluxo que termine em "Guardar registro".</p>
        </Empty>
      ) : null}
      <ul className="cards">
        {list.items.map((record) => (
          <li key={record.id} className="card stack">
            <div className="row between">
              <h2>
                <code>{record.list}</code>
              </h2>
              <ModeBadge mode={record.mode} />
            </div>
            <p className="small muted">
              {formatDateTime(record.createdAt)}. <Link href={`/app/runs/${record.runId}`}>Ver execução</Link>
            </p>
            <JsonView value={record.value} />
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
