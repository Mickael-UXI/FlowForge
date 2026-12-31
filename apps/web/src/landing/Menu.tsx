'use client';

import { useEffect, useState } from 'react';

const LINKS = [
  ['#como', 'Como funciona'],
  ['#execucoes', 'Execuções'],
  ['#recursos', 'Recursos'],
] as const;

/** Section links; on small screens they open from a button. */
export function Menu() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, []);
  return (
    <>
      <nav className={`nav${open ? ' open' : ''}`} id="secoes" aria-label="Seções">
        {LINKS.map(([href, label]) => (
          <a key={href} href={href} onClick={() => setOpen(false)}>
            {label}
          </a>
        ))}
      </nav>
      <button type="button" className="menu-button needs-js" aria-expanded={open} aria-controls="secoes" onClick={() => setOpen(!open)}>
        Menu
      </button>
    </>
  );
}
