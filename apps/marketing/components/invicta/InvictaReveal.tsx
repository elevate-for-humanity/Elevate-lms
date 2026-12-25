'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Scroll-triggered reveal for the Invicta product page (owner spec,
 * Dec 25, 2026: premium launch-page motion — fast, confident reveals
 * down the page). The motion itself is transform/opacity only and is
 * defined by the `.invicta-reveal` rules in the page's style block.
 *
 * Robustness contract:
 * - Server-rendered and no-JS states are fully VISIBLE. The hidden
 *   "armed" state is applied only after mount, only when motion is
 *   allowed, and only until the element first intersects the viewport.
 * - `prefers-reduced-motion` (or no IntersectionObserver) reveals
 *   immediately with no transition.
 */
export function InvictaReveal({
  children,
  delayMs = 0,
}: {
  children: ReactNode;
  delayMs?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'idle' | 'armed' | 'shown'>('idle');

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof IntersectionObserver === 'undefined') {
      setState('shown');
      return;
    }
    setState('armed');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState('shown');
          observer.disconnect();
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -8% 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={state === 'idle' ? undefined : 'invicta-reveal'}
      data-revealed={state === 'shown' ? 'true' : undefined}
      style={delayMs ? { transitionDelay: `${delayMs}ms` } : undefined}
    >
      {children}
    </div>
  );
}
