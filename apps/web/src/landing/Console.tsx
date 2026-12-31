'use client';

import { useEffect, useState } from 'react';

/** The path of the triage template when the demo API fails once. */
const STEPS = [
  'Receber evento: pedido P-1042',
  'Total de R$ 500 ou mais? Sim',
  'Solicitar revisão: a API respondeu 503',
  'Tentativa 2 de 3: a API respondeu 200',
  'Registro guardado em revisão',
];
const STEP_EVERY_MS = 1300;
const HOLD_TICKS = 3;

export function Console() {
  // All done until the script runs, so the text is complete without it.
  const [tick, setTick] = useState(STEPS.length);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setTick(0);
    const timer = setInterval(() => setTick((value) => (value + 1) % (STEPS.length + HOLD_TICKS)), STEP_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="console" data-reveal>
      <ol aria-label="Passos de uma execução de exemplo">
        {STEPS.map((step, index) => (
          <li key={step} className={index < tick ? 'done' : index === tick ? 'working' : undefined}>
            <span className="dot" aria-hidden="true" />
            {step}
          </li>
        ))}
      </ol>
    </div>
  );
}
