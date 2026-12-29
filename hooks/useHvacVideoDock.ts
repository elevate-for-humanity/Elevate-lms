'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

/** Keep optional public assistance below the visible film, then float it again. */
export function useHvacVideoDock(enabled = true) {
  const pathname = usePathname();
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const [filmVisible, setFilmVisible] = useState(false);

  useEffect(() => {
    setDock(null);
    setFilmVisible(false);
    if (!enabled || pathname !== '/programs/hvac-technician') return;
    let active = true;
    let observer: IntersectionObserver | undefined;
    let video: Element | null = null;
    let target: HTMLElement | null = null;
    let visible = false;
    const attach = () => {
      if (!active) return;
      const nextVideo = document.querySelector('main video[data-hvac-hero-video], main video[data-hvac-program-video]');
      const nextTarget = document.querySelector<HTMLElement>('[data-hvac-video-assistance="ready"]');
      if (nextVideo === video && nextTarget === target) return;
      target = nextTarget;
      if (nextVideo === video) {
        setDock(visible ? target : null);
        return;
      }
      observer?.disconnect();
      video = nextVideo;
      visible = false;
      setFilmVisible(false);
      setDock(null);
      if (!video) return;
      const observedVideo = video;
      observer = new IntersectionObserver((entries, source) => {
        if (!active || observer !== source || !observedVideo.isConnected) return;
        for (const entry of entries) {
          if (entry.target !== observedVideo) continue;
          visible = entry.isIntersecting;
          setFilmVisible(visible);
          setDock(visible && target?.isConnected ? target : null);
        }
      });
      observer.observe(observedVideo);
    };
    // Streaming and hydration recovery can replace an already discovered hero.
    // Observe only on this route, and rebind only when the actual nodes change.
    const changes = new MutationObserver(attach);
    changes.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-hvac-video-assistance'],
    });
    attach();
    return () => {
      active = false;
      observer?.disconnect();
      changes.disconnect();
    };
  }, [enabled, pathname]);

  return { dock, pending: enabled && pathname === '/programs/hvac-technician' && filmVisible && !dock };
}
