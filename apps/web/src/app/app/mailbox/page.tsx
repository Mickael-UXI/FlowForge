'use client';

import { formatDateTime } from '@/lib/format';
import { useResource } from '@/lib/resource';
import { Empty, ErrorState, Loading } from '@/ui/States';

interface Message {
  id: string;
  subject: string;
  body: string;
  createdAt: string;
}

export default function MailboxPage() {
  const { data, error, loading, reload } = useResource<{ items: Message[] }>('/v1/dev/mailbox');
  return (
    <div className="page">
      <h1>Caixa local</h1>
      <p className="muted">Na demonstração, nenhum e-mail sai desta máquina. Aqui ficam as mensagens enviadas para o seu endereço.</p>
      {error && !data ? <ErrorState error={error} onRetry={reload} /> : null}
      {loading ? <Loading /> : null}
      {data && !data.items.length ? <Empty title="Nenhuma mensagem" /> : null}
      <ul className="stack">
        {data?.items.map((message) => (
          <li key={message.id} className="card stack">
            <h2>{message.subject}</h2>
            <p className="small muted">{formatDateTime(message.createdAt)}</p>
            <pre className="json">{message.body}</pre>
          </li>
        ))}
      </ul>
    </div>
  );
}
