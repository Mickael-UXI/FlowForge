'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { ApiFailure } from '@/lib/api';
import { api } from '@/lib/api';

function Accept() {
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [error, setError] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);
  const back = `/invite?token=${encodeURIComponent(token)}`;

  const accept = async () => {
    setPending(true);
    setError(null);
    try {
      const { workspaceId } = await api<{ workspaceId: string }>('/v1/invitations/accept', { method: 'POST', body: { token } });
      window.localStorage.setItem('flowforge.workspace', workspaceId);
      router.replace('/app');
    } catch (failure) {
      setError(failure as ApiFailure);
      setPending(false);
    }
  };

  return (
    <div className="stack">
      <h1>Convite para um workspace</h1>
      {!token ? <p>Este endereço não tem um convite.</p> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error.message}
        </p>
      ) : null}
      {error?.status === 401 ? (
        <p>
          <Link href={`/login?next=${encodeURIComponent(back)}`}>Entre</Link> ou{' '}
          <Link href={`/signup?next=${encodeURIComponent(back)}`}>crie sua conta</Link> com o e-mail que recebeu o convite.
        </p>
      ) : null}
      <button type="button" className="btn btn-primary" disabled={!token || pending} onClick={() => void accept()}>
        {pending ? 'Aguarde…' : 'Aceitar convite'}
      </button>
    </div>
  );
}

export default function InvitePage() {
  return (
    <main className="auth">
      <div className="card">
        <Suspense>
          <Accept />
        </Suspense>
      </div>
    </main>
  );
}
