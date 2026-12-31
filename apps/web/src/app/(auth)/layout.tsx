import Link from 'next/link';
import type { ReactNode } from 'react';
import { trackPath } from '@/lib/track';
import { Brand } from '@/ui/Brand';

const START = { x: 24, y: 96 };
const SWITCH = { x: 168, y: 96 };
const ENDS = [
  { x: 392, y: 32 },
  { x: 392, y: 164 },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-poster" aria-hidden="true">
        <p>Arraste. Conecte. Automatize.</p>
        <svg viewBox="0 0 420 200" focusable="false">
          <g className="poster-tracks">
            <path d={trackPath(START, SWITCH)} />
            <path d={trackPath(SWITCH, ENDS[0]!)} />
            <path className="second" d={trackPath(SWITCH, ENDS[1]!)} />
          </g>
          <g className="poster-stations">
            <rect x={START.x - 14} y={START.y - 14} width={28} height={28} rx={5} />
            <rect className="choice" x={SWITCH.x - 12} y={SWITCH.y - 12} width={24} height={24} rx={4} transform={`rotate(45 ${SWITCH.x} ${SWITCH.y})`} />
            {ENDS.map((end) => (
              <circle key={end.y} cx={end.x} cy={end.y} r={14} />
            ))}
          </g>
        </svg>
      </div>
      <div className="auth-form">
        <Link className="brand-mark" href="/">
          <Brand />
        </Link>
        <div className="card">{children}</div>
      </div>
    </main>
  );
}
