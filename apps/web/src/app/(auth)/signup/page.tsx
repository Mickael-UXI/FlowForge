'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { authCall } from '@/lib/api';
import { AuthForm, Field, safeNext } from '@/ui/AuthForm';

function SignupForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  return (
    <div className="stack">
      <h1>Criar conta</h1>
      <AuthForm
        label="Criar conta"
        submit={async (data) => {
          await authCall('/sign-up/email', { name: data.get('name'), email: data.get('email'), password: data.get('password') });
          router.replace(next);
        }}
      >
        <Field label="Nome" name="name" autoComplete="name" required maxLength={80} />
        <Field label="E-mail" name="email" type="email" autoComplete="email" required />
        <Field label="Senha" name="password" type="password" autoComplete="new-password" required minLength={10} hint="Pelo menos 10 caracteres." />
      </AuthForm>
      <p className="small">
        <Link href={`/login?next=${encodeURIComponent(next)}`}>Já tenho conta</Link>
      </p>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}
