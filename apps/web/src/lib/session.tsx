'use client';

import { can, type Capability, type Me, type WorkspaceMembership } from '@flowforge/engine';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ErrorState, Loading } from '@/ui/States';
import type { ApiFailure} from './api';
import { api, authCall, setAccessLostHandler, setWorkspace } from './api';

const STORAGE_KEY = 'flowforge.workspace';

interface Session {
  me: Me;
  workspace: WorkspaceMembership;
  can: (capability: Capability) => boolean;
  switchWorkspace: (id: string) => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession outside SessionProvider');
  return session;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<ApiFailure | null>(null);
  const [selected, setSelected] = useState('');

  const toLogin = useCallback(() => {
    router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }, [router]);

  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>('/v1/me'));
      setError(null);
    } catch (failure) {
      const problem = failure as ApiFailure;
      if (problem.status === 401) toLogin();
      else setError(problem);
    }
  }, [toLogin]);

  useEffect(() => {
    setSelected(window.localStorage.getItem(STORAGE_KEY) ?? '');
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setAccessLostHandler((status) => (status === 401 ? toLogin() : void refresh()));
  }, [refresh, toLogin]);

  // Permissions can change while a page stays open.
  useEffect(() => {
    void refresh();
  }, [pathname, refresh]);

  if (error && !me) return <ErrorState error={error} onRetry={refresh} />;
  const workspace = me?.workspaces.find((item) => item.id === selected) ?? me?.workspaces[0];
  if (!me || !workspace) return <Loading label="Abrindo seu workspace…" />;
  setWorkspace(workspace.id);

  const value: Session = {
    me,
    workspace,
    can: (capability) => can(workspace, capability),
    switchWorkspace: (id) => {
      window.localStorage.setItem(STORAGE_KEY, id);
      setWorkspace(id);
      setSelected(id);
    },
    refresh,
    signOut: async () => {
      await authCall('/sign-out', {});
      setWorkspace('');
      router.replace('/login');
    },
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
