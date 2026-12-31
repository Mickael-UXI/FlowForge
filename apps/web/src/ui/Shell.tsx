'use client';

import { ROLE_LABELS } from '@flowforge/engine';
import { LogOut, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useSession } from '@/lib/session';
import { Brand } from './Brand';
import { ThemeToggle } from './ThemeToggle';

type Stop = [href: string, label: string];

/** Where the work happens. */
const WORK: Stop[] = [
  ['/app', 'Painel'],
  ['/app/flows', 'Fluxos'],
  ['/app/library', 'Biblioteca'],
  ['/app/runs', 'Execuções'],
  ['/app/records', 'Registros'],
];
/** What keeps it running. */
const UPKEEP: Stop[] = [
  ['/app/connections', 'Conexões'],
  ['/app/team', 'Equipe'],
  ['/app/settings', 'Configurações'],
  ['/app/health', 'Saúde'],
];
const MAILBOX: Stop = ['/app/mailbox', 'Caixa local'];

export function Shell({ children }: { children: ReactNode }) {
  const { me, workspace, switchWorkspace, signOut } = useSession();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  const current = (href: string) => (href === '/app' ? pathname === '/app' : pathname.startsWith(href));
  const line = (stops: Stop[], className: string) => (
    <ul className={`line ${className}`}>
      {stops.map(([href, label]) => (
        <li key={href}>
          <Link href={href} aria-current={current(href) ? 'page' : undefined}>
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <div className={`shell${open ? ' nav-open' : ''}`}>
      <a className="skip" href="#conteudo">
        Pular para o conteúdo
      </a>
      <div className="topbar-mobile">
        <Link href="/app">
          <Brand />
        </Link>
        <button type="button" className="btn" aria-expanded={open} aria-controls="menu-principal" onClick={() => setOpen(!open)}>
          {open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          Menu
        </button>
      </div>
      <aside className="sidebar" id="menu-principal">
        <Link className="brand-mark" href="/app">
          <Brand />
        </Link>
        <label className="field">
          <span className="small">Workspace</span>
          <select className="input" value={workspace.id} onChange={(event) => switchWorkspace(event.target.value)}>
            {me.workspaces.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <nav className="lines" aria-label="Principal">
          {line(WORK, 'line-work')}
          {line(me.demo ? [...UPKEEP, MAILBOX] : UPKEEP, 'line-upkeep')}
        </nav>
        <div className="foot">
          <p className="small">
            {me.user.name}
            <br />
            <span style={{ opacity: 0.75 }}>{ROLE_LABELS[workspace.role]}</span>
          </p>
          <ThemeToggle />
          <button type="button" className="btn btn-quiet" onClick={() => void signOut()}>
            <LogOut size={18} aria-hidden="true" />
            Sair
          </button>
        </div>
      </aside>
      {/* Remounting on workspace change drops every value from the previous one. */}
      <main className="main" id="conteudo" key={workspace.id}>
        {children}
      </main>
    </div>
  );
}
