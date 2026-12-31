'use client';

import { ROLE_LABELS } from '@flowforge/engine';
import {
  Activity,
  Database,
  HeartPulse,
  LayoutDashboard,
  Library,
  LogOut,
  Mail,
  Menu,
  Plug,
  Settings,
  Users,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useSession } from '@/lib/session';
import { ThemeToggle } from './ThemeToggle';

const LINKS: [string, string, LucideIcon][] = [
  ['/app', 'Painel', LayoutDashboard],
  ['/app/flows', 'Fluxos', Workflow],
  ['/app/library', 'Biblioteca', Library],
  ['/app/runs', 'Execuções', Activity],
  ['/app/records', 'Registros', Database],
  ['/app/connections', 'Conexões', Plug],
  ['/app/team', 'Equipe', Users],
  ['/app/settings', 'Configurações', Settings],
  ['/app/health', 'Saúde', HeartPulse],
];

export function Shell({ children }: { children: ReactNode }) {
  const { me, workspace, switchWorkspace, signOut } = useSession();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  const links = me.demo ? [...LINKS, ['/app/mailbox', 'Caixa local', Mail] as [string, string, LucideIcon]] : LINKS;
  const current = (href: string) => (href === '/app' ? pathname === '/app' : pathname.startsWith(href));
  const brand = <img src="/marca/flowforge-assinatura-clara.png" alt="FlowForge" width={720} height={226} />;

  return (
    <div className={`shell${open ? ' nav-open' : ''}`}>
      <a className="skip" href="#conteudo">
        Pular para o conteúdo
      </a>
      <div className="topbar-mobile">
        <Link href="/app">{brand}</Link>
        <button type="button" className="btn" aria-expanded={open} aria-controls="menu-principal" onClick={() => setOpen(!open)}>
          {open ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          Menu
        </button>
      </div>
      <aside className="sidebar" id="menu-principal">
        <Link className="brand" href="/app">
          {brand}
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
        <nav aria-label="Principal">
          <ul>
            {links.map(([href, label, Icon]) => (
              <li key={href}>
                <Link href={href} aria-current={current(href) ? 'page' : undefined}>
                  <Icon size={18} aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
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
