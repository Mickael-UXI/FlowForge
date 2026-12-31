'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const CONDENSE_AFTER_PX = 40;
const REVEAL_STAGGER_S = 0.12;
const MAX_TILT_DEG = 7;

/**
 * Scroll and pointer motion for the landing page. The markup is complete without
 * it: the `js` class is what allows anything to start hidden.
 */
export function Effects({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current!;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.classList.add('js');
    const header = root.querySelector<HTMLElement>('[data-header]');
    const flight = root.querySelector<HTMLElement>('[data-flight]');
    const cleanups: (() => void)[] = [];
    const listen = <K extends keyof HTMLElementEventMap>(node: HTMLElement, type: K, handler: (event: HTMLElementEventMap[K]) => void) => {
      node.addEventListener(type, handler);
      cleanups.push(() => node.removeEventListener(type, handler));
    };

    const onScroll = () => {
      if (header) {
        const room = document.documentElement.scrollHeight - window.innerHeight;
        header.classList.toggle('condensed', window.scrollY > CONDENSE_AFTER_PX);
        header.style.setProperty('--progress', room > 0 ? String(window.scrollY / room) : '0');
      }
      if (flight) {
        // Starts when the line shows up near the bottom and ends at mid screen.
        const progress = (window.innerHeight * 0.9 - flight.getBoundingClientRect().top) / (window.innerHeight * 0.45);
        flight.style.setProperty('--progress', String(still ? 1 : Math.min(1, Math.max(0, progress))));
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    cleanups.push(() => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    });
    onScroll();

    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('in');
          seen.unobserve(entry.target);
        }
      },
      { threshold: 0.12 },
    );
    for (const node of root.querySelectorAll<HTMLElement>('[data-reveal]')) {
      const siblings = Array.from(node.parentElement!.children);
      const index = node.parentElement!.classList.contains('grid') ? siblings.indexOf(node) : 0;
      node.style.setProperty('--delay', `${index * REVEAL_STAGGER_S}s`);
      seen.observe(node);
    }
    cleanups.push(() => seen.disconnect());

    for (const card of root.querySelectorAll<HTMLElement>('[data-tilt]')) {
      listen(card, 'pointermove', (event) => {
        // Touch would leave the card crooked after the finger lifts.
        if (still || event.pointerType !== 'mouse') return;
        const box = card.getBoundingClientRect();
        card.style.setProperty('--rx', `${-((event.clientY - box.top) / box.height - 0.5) * MAX_TILT_DEG}deg`);
        card.style.setProperty('--ry', `${((event.clientX - box.left) / box.width - 0.5) * MAX_TILT_DEG}deg`);
      });
      listen(card, 'pointerleave', () => {
        card.style.removeProperty('--rx');
        card.style.removeProperty('--ry');
      });
    }
    for (const card of root.querySelectorAll<HTMLElement>('[data-glow]')) {
      listen(card, 'pointermove', (event) => {
        const box = card.getBoundingClientRect();
        card.style.setProperty('--x', `${event.clientX - box.left}px`);
        card.style.setProperty('--y', `${event.clientY - box.top}px`);
      });
    }

    return () => {
      for (const cleanup of cleanups) cleanup();
      root.classList.remove('js');
    };
  }, []);

  return (
    <div className="landing" ref={ref}>
      {children}
    </div>
  );
}
