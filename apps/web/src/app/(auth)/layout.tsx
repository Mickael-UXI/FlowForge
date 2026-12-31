import Link from 'next/link';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth">
      <div className="card">
        <Link className="brand" href="/">
          <img src="/marca/flowforge-assinatura-clara.png" alt="FlowForge" width={720} height={226} />
        </Link>
        {children}
      </div>
    </main>
  );
}
