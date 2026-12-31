'use client';

import Link from 'next/link';
import { useState } from 'react';
import { authCall } from '@/lib/api';
import { AuthForm, Field } from '@/ui/AuthForm';

export default function ForgotPage() {
  const [sent, setSent] = useState(false);
  return (
    <div className="stack">
      <h1>Recuperar a senha</h1>
      {sent ? (
        <p role="status">
          Se existir uma conta com esse e-mail, um link foi enviado. Na demonstração local, a mensagem aparece no terminal da API.
        </p>
      ) : (
        <AuthForm
          label="Enviar link"
          submit={async (data) => {
            await authCall('/request-password-reset', { email: data.get('email'), redirectTo: '/reset-password' });
            setSent(true);
          }}
        >
          <Field label="E-mail" name="email" type="email" autoComplete="email" required />
        </AuthForm>
      )}
      <p className="small">
        <Link href="/login">Voltar para entrar</Link>
      </p>
    </div>
  );
}
