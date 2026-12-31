'use client';

import { CircleAlert } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { ApiFailure } from '@/lib/api';

/** A form with one submit action, its pending state and its error message. */
export function AuthForm({ submit, label, children }: { submit: (data: FormData) => Promise<void>; label: string; children: ReactNode }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      await submit(data);
    } catch (failure) {
      setError((failure as ApiFailure).message);
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="stack" onSubmit={onSubmit} method="post">
      {children}
      {error ? (
        <p className="notice tone-error" role="alert">
          <CircleAlert size={18} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? 'Aguarde…' : label}
      </button>
    </form>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input className="input" {...input} />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

/** Only same-site paths are accepted as a destination after signing in. */
export function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : '/app';
}
