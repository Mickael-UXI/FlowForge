'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

const ORDER = ['system', 'light', 'dark'] as const;
type Theme = (typeof ORDER)[number];
const LABELS: Record<Theme, string> = { system: 'Tema do sistema', light: 'Tema claro', dark: 'Tema escuro' };
const ICONS = { system: Monitor, light: Sun, dark: Moon };
export const THEME_KEY = 'flowforge.theme';

export function ThemeToggle({ className = 'btn btn-quiet' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>('system');
  useEffect(() => {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') setTheme(stored);
  }, []);

  const Icon = ICONS[theme];
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length]!;
        setTheme(next);
        if (next === 'system') {
          delete document.documentElement.dataset.theme;
          window.localStorage.removeItem(THEME_KEY);
        } else {
          document.documentElement.dataset.theme = next;
          window.localStorage.setItem(THEME_KEY, next);
        }
      }}
    >
      <Icon size={18} aria-hidden="true" />
      {LABELS[theme]}
    </button>
  );
}
