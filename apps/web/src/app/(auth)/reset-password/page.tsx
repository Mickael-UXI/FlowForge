'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { authCall } from '@/lib/api';
import { AuthForm, Field } from '@/ui/AuthForm';

function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get('token');
  if (!token) {
    return (
      <p>
        Este link não vale mais. <Link href="/forgot">Peça um novo</Link>.
      </p>
    );
  }
  return (
    <AuthForm
      label="Salvar nova senha"
      submit={async (data) => {
        await authCall('/reset-password', { token, newPassword: data.get('password') });
        router.replace('/login');
      }}
    >
      <Field label="Nova senha" name="password" type="password" autoComplete="new-password" required minLength={10} hint="Pelo menos 10 caracteres." />
    </AuthForm>
  );
}

export default function ResetPage() {
  return (
    <div className="stack">
      <h1>Nova senha</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </div>
  );
}
