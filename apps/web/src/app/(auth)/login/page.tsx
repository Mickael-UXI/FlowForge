'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { authCall } from '@/lib/api';
import { AuthForm, Field, safeNext } from '@/ui/AuthForm';

function LoginForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const [demo, setDemo] = useState(false);
  const form = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch('/v1/health')
      .then((response) => response.json())
      .then((data: { demo?: boolean }) => setDemo(Boolean(data.demo)))
      .catch(() => setDemo(false));
  }, []);

  const fillDemo = () => {
    const inputs = form.current!.querySelectorAll('input');
    inputs[0]!.value = 'demo@flowforge.local';
    inputs[1]!.value = 'flowforge-local-demo';
  };

  return (
    <div className="stack" ref={form}>
      <h1>Entrar</h1>
      <AuthForm
        label="Entrar"
        submit={async (data) => {
          await authCall('/sign-in/email', { email: data.get('email'), password: data.get('password') });
          router.replace(next);
        }}
      >
        <Field label="E-mail" name="email" type="email" autoComplete="email" required />
        <Field label="Senha" name="password" type="password" autoComplete="current-password" required />
      </AuthForm>
      {demo ? (
        <button type="button" className="btn" onClick={fillDemo}>
          Preencher a conta de demonstração local
        </button>
      ) : null}
      <p className="small">
        <Link href={`/signup?next=${encodeURIComponent(next)}`}>Criar conta</Link>
        {' | '}
        <Link href="/forgot">Esqueci a senha</Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
