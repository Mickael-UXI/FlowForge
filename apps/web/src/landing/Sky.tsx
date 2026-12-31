'use client';

import { useEffect, useRef } from 'react';
import { startSky } from './sky';

export function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => startSky(ref.current!, window.matchMedia('(prefers-reduced-motion: reduce)').matches), []);
  return <canvas ref={ref} className="sky" aria-hidden="true" />;
}
