'use client';

import { useEffect, useRef, useState } from 'react';
import { createAmbient, type Ambient } from './music';

export function MusicButton() {
  const engine = useRef<Ambient | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(
    () => () => {
      engine.current?.dispose();
      engine.current = null;
    },
    [],
  );
  // Music that keeps playing in a hidden tab is a nuisance.
  useEffect(() => {
    const onVisibility = () => {
      if (!playing) return;
      if (document.hidden) engine.current?.pause();
      else void engine.current?.play();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [playing]);

  return (
    <button
      type="button"
      className="sound needs-js"
      aria-pressed={playing}
      onClick={() => {
        if (playing) {
          engine.current?.pause();
          return setPlaying(false);
        }
        engine.current ??= createAmbient();
        engine.current.play().then(
          () => setPlaying(true),
          () => setPlaying(false),
        );
      }}
    >
      <span className="sound-bars" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="sound-label">Música</span>
    </button>
  );
}
