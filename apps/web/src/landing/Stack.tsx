'use client';

import { useEffect, useRef, useState } from 'react';

/** Three plates, bottom to top: event, decision, action (site-bonito recipe in React). */
const LAYERS = ['Evento', 'Decisão', 'Ação'];
const ORBITERS = [
  { radius: 0.95, height: 0.25, bob: 0.18, speed: 0.55, phase: 0 },
  { radius: 1.12, height: -0.1, bob: 0.12, speed: 0.4, phase: 2.2 },
  { radius: 0.82, height: 0.55, bob: 0.1, speed: 0.75, phase: 4.1 },
];
const SLICES = [6, 5, 4, 3, 2, 1];
const SLICE_PX = 2;
const INTRO_SECONDS = 2.2;
const TILT_DEG = 60;
const BASE_TURN_DEG = 45;
const SWAY_DEG = 8;
const POINTER_TURN_DEG = 14;
const POINTER_TILT_DEG = 6;
const EASING = 6;
const DRAG_TURN = 0.5;
const SPIN_FRICTION = 2.5;
const CLICK_SLOP_PX = 6;
/** Gaps and drop height as shares of the plate size. */
const REST_GAP = 0.17;
const EXPLODED_GAP = 0.42;
const DROP_HEIGHT = 0.45;
const DROP_STAGGER = 0.18;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const easeOut = (value: number) => 1 - (1 - value) ** 3;

export function Stack() {
  const hostRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const resumeRef = useRef<() => void>(() => {});
  const [open, setOpen] = useState(false);

  const flip = () => {
    openRef.current = !openRef.current;
    setOpen(openRef.current);
    resumeRef.current();
  };

  useEffect(() => {
    const host = hostRef.current!;
    const stage = host.querySelector<HTMLElement>('.stack-stage')!;
    const world = host.querySelector<HTMLElement>('.stack-world')!;
    const layers = Array.from(host.querySelectorAll<HTMLElement>('.layer'));
    const orbiters = Array.from(host.querySelectorAll<HTMLElement>('.orbiter'));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let spread = 0;
    let spin = 0;
    let velocity = 0;
    let dragging: { x: number; from: number } | null = null;
    let visible = false;
    let frame = 0;
    let startedAt = 0;
    let lastAt = 0;
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };

    const draw = (now: number) => {
      startedAt ||= now;
      const elapsed = Math.min(0.1, lastAt ? (now - lastAt) / 1000 : 0);
      lastAt = now;
      const time = (now - startedAt) / 1000;
      const size = layers[0]!.offsetWidth;
      const blend = 1 - Math.exp(-EASING * elapsed);
      pointer.x += (pointer.targetX - pointer.x) * blend;
      pointer.y += (pointer.targetY - pointer.y) * blend;
      // Scrolling the stack away pulls the plates apart.
      const scrolled = clamp01(-host.getBoundingClientRect().top / host.clientHeight);
      const target = Math.max(openRef.current ? 1 : 0, scrolled);
      spread = still ? Number(openRef.current) : spread + (target - spread) * blend;
      if (!dragging) {
        spin += velocity * elapsed;
        velocity *= Math.exp(-SPIN_FRICTION * elapsed);
      }
      const sway = still ? 0 : Math.sin(time * 0.5) * SWAY_DEG;
      const turn = BASE_TURN_DEG + sway + spin + pointer.x * POINTER_TURN_DEG;
      const tilt = TILT_DEG - pointer.y * POINTER_TILT_DEG;
      world.style.transform = `rotateX(${tilt}deg) rotateZ(${turn}deg)`;

      const intro = still ? 1 : clamp01(time / INTRO_SECONDS);
      const gap = (REST_GAP + (EXPLODED_GAP - REST_GAP) * spread) * size;
      const middle = (layers.length - 1) / 2;
      const duration = 1 - DROP_STAGGER * (layers.length - 1);
      layers.forEach((layer, index) => {
        const landed = easeOut(clamp01((intro - index * DROP_STAGGER) / duration));
        const height = (index - middle) * gap + (1 - landed) * DROP_HEIGHT * size * (1 + index * 0.4);
        layer.style.transform = `translateZ(${height}px)`;
        layer.style.opacity = String(clamp01(landed * 2));
      });
      orbiters.forEach((node, index) => {
        const route = ORBITERS[index]!;
        const angle = (still ? 1.2 : time) * route.speed + route.phase;
        const x = Math.cos(angle) * route.radius * size;
        const y = Math.sin(angle) * route.radius * size;
        const z = (route.height + Math.sin(angle * 2) * route.bob) * size;
        // Turned back toward the camera so it never shows edge on.
        node.style.transform = `translate3d(${x}px, ${y}px, ${z}px) rotateZ(${-turn}deg) rotateX(${-tilt}deg)`;
      });
    };

    const loop = (now: number) => {
      draw(now);
      if (visible && !still && !document.hidden) frame = requestAnimationFrame(loop);
    };
    const resume = () => {
      cancelAnimationFrame(frame);
      lastAt = 0;
      if (visible) frame = requestAnimationFrame(loop);
    };
    resumeRef.current = () => {
      if (still) resume();
    };

    const down = (event: PointerEvent) => {
      dragging = { x: event.clientX, from: event.clientX };
      velocity = 0;
      stage.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!dragging) return;
      const step = event.clientX - dragging.x;
      dragging.x = event.clientX;
      spin += step * DRAG_TURN;
      velocity = step * DRAG_TURN * 60;
    };
    const release = (event: PointerEvent) => {
      if (!dragging) return;
      // A press that did not travel is a click, which opens the stack.
      const clicked = event.type === 'pointerup' && Math.abs(event.clientX - dragging.from) < CLICK_SLOP_PX;
      dragging = null;
      if (clicked) flip();
    };
    const look = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      pointer.targetX = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.targetY = (event.clientY / window.innerHeight) * 2 - 1;
    };

    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    if (!still) window.addEventListener('pointermove', look, { passive: true });
    const sight = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) resume();
    });
    sight.observe(host);
    const sizes = new ResizeObserver(resume);
    sizes.observe(host);
    document.addEventListener('visibilitychange', resume);

    return () => {
      cancelAnimationFrame(frame);
      sight.disconnect();
      sizes.disconnect();
      stage.removeEventListener('pointerdown', down);
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', release);
      stage.removeEventListener('pointercancel', release);
      window.removeEventListener('pointermove', look);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);

  return (
    <div className="stack3d" data-stack ref={hostRef}>
      <div className="stack-stage">
        <div className="stack-world" aria-hidden="true">
          {LAYERS.map((name, index) => (
            <div className="layer" key={name}>
              {SLICES.map((slice) => (
                <div className="slab" key={slice} style={{ transform: `translateZ(${-slice * SLICE_PX}px)` }} />
              ))}
              <div className="face">
                {index === LAYERS.length - 1 ? <img className="emblem" src="/marca/flowforge-simbolo.png" alt="" draggable={false} /> : null}
                {name}
              </div>
            </div>
          ))}
          {ORBITERS.map((route) => (
            <span className="orbiter" key={route.phase} />
          ))}
        </div>
      </div>
      <p className="sr-only">Um fluxo em três camadas: o evento entra, a decisão escolhe o caminho e a ação é executada.</p>
      <button type="button" className="btn-ghost stack-toggle needs-js" aria-pressed={open} onClick={flip}>
        {open ? 'Fechar camadas' : 'Abrir camadas'}
      </button>
    </div>
  );
}
