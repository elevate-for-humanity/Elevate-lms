'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useHvacVideoDock } from '@/hooks/useHvacVideoDock';
import {
  NATURAL_VOICE_STOP_EVENT,
  stopAllNaturalVoicePlayback,
  useNaturalVoice,
} from '@/components/voice/useNaturalVoice';

// Version the preference after restoring prerecorded scroll narration. This
// clears stale "off" state left by the previously silent implementation while
// preserving every new choice the visitor makes from this release onward.
const NARRATION_PREFERENCE_KEY = 'elevate:scroll-narration';
const LEGACY_NARRATION_PREFERENCE_KEY = 'elevate:scroll-narration:v2';
const SECTION_PAUSE_MS = 1000;
const SCROLL_SETTLE_MS = 220;
const NARRATION_GESTURE_NOTICE = 'Touch or click the page to start narration.';

function narrationFor(section: HTMLElement) {
  return section.dataset.narration?.replace(/\s+/g, ' ').trim().slice(0, 2400) ?? '';
}

function narrationSourceFor(section: HTMLElement) {
  return section.dataset.narrationSrc?.trim() || undefined;
}

function narrationVoiceFor(section: HTMLElement) {
  return section.dataset.narrationVoice === 'warm' ? 'warm' : 'coral';
}

function narrationRateFor(section: HTMLElement) {
  const value = Number(section.dataset.narrationRate);
  // Page narration should sound like a capable guide speaking naturally.
  // Rates below 0.9 stretch prerecorded audio and make consonants sound
  // slurred, so legacy slow-rate attributes are normalized here.
  return Number.isFinite(value) && value >= 0.9 && value <= 1.1 ? value : 1;
}

function narrationStyleFor(section: HTMLElement) {
  const value = section.dataset.narrationStyle;
  return value === 'instructor' || value === 'commercial' || value === 'default'
    ? value
    : 'assistant';
}

function pauseOtherAudibleMedia(except?: HTMLMediaElement) {
  const group = except?.closest('[data-media-playback-group]');
  document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((media) => {
    if (media === except || (group && media.closest('[data-media-playback-group]') === group) || media.paused || media.muted || media.volume === 0) return;
    media.pause();
  });
}

function sectionVisibleRatio(section: HTMLElement) {
  const rect = section.getBoundingClientRect();
  const visibleHeight = Math.max(
    0,
    Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0),
  );
  return rect.height > 0 ? visibleHeight / Math.min(rect.height, window.innerHeight) : 0;
}

function mostVisiblePageSection() {
  const sections = Array.from(
    document.querySelectorAll<HTMLElement>(':is(main, #main-content) [data-scroll-narration]'),
  ).filter((section) => section.dataset.narrationDisabled !== 'true');
  let best: { section: HTMLElement; visibleRatio: number } | null = null;

  for (const section of sections) {
    const visibleRatio = sectionVisibleRatio(section);
    if (!best || visibleRatio > best.visibleRatio) best = { section, visibleRatio };
  }

  return best && best.visibleRatio >= 0.35 ? best.section : null;
}

export function ScrollNarrator() {
  const pathname = usePathname();
  const { dock: videoDock, pending: videoDockPending } = useHvacVideoDock();
  // The public site is a guided, narrated experience by default. Browsers may
  // still require one tap before allowing audible playback; an explicit "off"
  // choice is persisted so accessibility and visitor preference remain authoritative.
  const [enabled, setEnabled] = useState(true);
  const [hasNarration, setHasNarration] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  useEffect(() => setNoticeDismissed(false), [notice]);
  const narratedRef = useRef(new Set<string>());
  const pendingRef = useRef<string | null>(null);
  const playbackGenerationRef = useRef(0);
  const speakingRef = useRef(false);
  const startingOwnVoiceRef = useRef(false);
  const transitionTimerRef = useRef(0);
  const quietUntilRef = useRef(0);
  const continueRef = useRef<() => void>(() => {});
  const lastNarrationRef = useRef<{ section: HTMLElement; text: string; source?: string } | null>(
    null,
  );
  const { play, prepare, stop } = useNaturalVoice();

  const narrateVisibleSection = useCallback(async (replay = false) => {
    if (document.querySelector("dialog[data-visitor-commercial][open]")) return false;
    // A section owns the voice while it owns the screen, including fetch
    // time. The scroll handler stops it when another section takes over the
    // screen; select the latest visible section afterwards rather than
    // queueing swiped-past copy.
    if (speakingRef.current || Date.now() < quietUntilRef.current) return false;
    // User-started media owns the sound until it finishes or is paused.
    if (Array.from(document.querySelectorAll<HTMLMediaElement>('audio, video')).some(
      (media) => !media.paused && (!media.muted && media.volume > 0 || media.hasAttribute('data-narrated-tour')),
    )) return false;
    // Browsers cannot play audible narration before a visitor gesture.
    // Do not generate billable provider speech while the document is still
    // untouched (including automated page-readiness checks). The existing
    // pointer/keyboard listener will begin narration on first interaction.
    if (typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      setNotice(NARRATION_GESTURE_NOTICE);
      return false;
    }
    const section = mostVisiblePageSection();
    if (!section) {
      // Mobile layouts frequently have spacing between narrated sections.
      // Keep the active script playing through that gap instead of cutting a
      // sentence off merely because the visitor continued scrolling.
      return false;
    }

    const text = narrationFor(section);
    if (!text) return false;
    const source = narrationSourceFor(section);
    const key = JSON.stringify([text, source || '', narrationVoiceFor(section)]);
    if (!replay && (narratedRef.current.has(key) || pendingRef.current === key)) return true;
    if (!replay && (
      lastNarrationRef.current?.section === section &&
      lastNarrationRef.current.text === text &&
      lastNarrationRef.current.source === source
    ))
      return true;

    lastNarrationRef.current = { section, text, source };
    pendingRef.current = key;
    speakingRef.current = true;
    const generation = ++playbackGenerationRef.current;
    pauseOtherAudibleMedia();
    startingOwnVoiceRef.current = true;
    let playbackBlocked = false;
    const playback = play(text, {
      src: source,
      voice: narrationVoiceFor(section),
      style: narrationStyleFor(section),
      rate: narrationRateFor(section),
      allowBrowserFallback: true,
      onPlaybackBlocked: () => { playbackBlocked = true; },
      onEnded: () => {
        if (generation !== playbackGenerationRef.current) return;
        speakingRef.current = false;
        narratedRef.current.add(key);
        quietUntilRef.current = Math.max(quietUntilRef.current, Date.now() + SECTION_PAUSE_MS);
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = window.setTimeout(
          () => continueRef.current(), quietUntilRef.current - Date.now(),
        );
      },
      onError: () => {
        if (generation !== playbackGenerationRef.current) return;
        speakingRef.current = false;
        pendingRef.current = null;
        lastNarrationRef.current = null;
      },
    });
    startingOwnVoiceRef.current = false;
    const started = await playback;
    if (generation !== playbackGenerationRef.current) return false;
    pendingRef.current = null;
    if (!started) {
      speakingRef.current = false;
      lastNarrationRef.current = null;
      setNotice(playbackBlocked
        ? NARRATION_GESTURE_NOTICE
        : 'Narration could not start. Turn narration off and on to retry.');
    } else {
      setNotice(null);
    }
    return started;
  }, [play]);

  useEffect(() => {
    continueRef.current = () => { void narrateVisibleSection(); };
  }, [narrateVisibleSection]);

  useEffect(() => {
    const governAudibleMedia = (event: Event) => {
      const media = event.target;
      if (!(media instanceof HTMLMediaElement) || media.paused || media.muted || media.volume === 0)
        return;
      playbackGenerationRef.current += 1;
      speakingRef.current = false;
      pendingRef.current = null;
      lastNarrationRef.current = null;
      window.clearTimeout(transitionTimerRef.current);
      stopAllNaturalVoicePlayback();
      pauseOtherAudibleMedia(media);
    };

    const releaseInterruptedNarration = () => {
      if (startingOwnVoiceRef.current) return;
      playbackGenerationRef.current += 1;
      speakingRef.current = false;
      pendingRef.current = null;
      lastNarrationRef.current = null;
      window.clearTimeout(transitionTimerRef.current);
    };
    const continueAfterMedia = (event: Event) => {
      const media = event.target;
      if (!enabled || !(media instanceof HTMLMediaElement) || speakingRef.current ||
          (media.muted && !media.hasAttribute('data-narrated-tour'))) return;
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = window.setTimeout(() => continueRef.current(), SECTION_PAUSE_MS);
    };
    window.addEventListener(NATURAL_VOICE_STOP_EVENT, releaseInterruptedNarration);
    document.addEventListener('ended', continueAfterMedia, true);
    document.addEventListener('pause', continueAfterMedia, true);
    document.addEventListener('play', governAudibleMedia, true);
    document.addEventListener('volumechange', governAudibleMedia, true);
    return () => {
      window.removeEventListener(NATURAL_VOICE_STOP_EVENT, releaseInterruptedNarration);
      document.removeEventListener('ended', continueAfterMedia, true);
      document.removeEventListener('pause', continueAfterMedia, true);
      document.removeEventListener('play', governAudibleMedia, true);
      document.removeEventListener('volumechange', governAudibleMedia, true);
    };
  }, [enabled]);

  useEffect(() => {
    // Privacy modes may reject even reading Storage. Narration preferences
    // must never crash the shared marketing layout or its streamed content.
    try {
      const preference =
        window.localStorage.getItem(NARRATION_PREFERENCE_KEY) ??
        window.localStorage.getItem(LEGACY_NARRATION_PREFERENCE_KEY);
      if (preference === 'off') setEnabled(false);
    } catch { /* Keep the in-memory preference when storage is unavailable. */ }
  }, []);

  useEffect(() => {
    // Marketing pages stream after the shared layout. Watch for their sections
    // instead of assuming the main content exists when this component mounts.
    const updateNarrationAvailability = () => {
      setHasNarration(
        document.querySelector(
          ':is(main, #main-content) [data-scroll-narration]:not([data-narration-disabled="true"])',
        ) !== null,
      );
    };
    updateNarrationAvailability();
    const observer = new MutationObserver(updateNarrationAvailability);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-scroll-narration', 'data-narration-disabled'],
    });
    return () => observer.disconnect();
  }, [pathname]);

  useEffect(() => {
    playbackGenerationRef.current += 1;
    speakingRef.current = false;
    quietUntilRef.current = 0;
    window.clearTimeout(transitionTimerRef.current);
    pendingRef.current = null;
    narratedRef.current.clear();
    lastNarrationRef.current = null;
    stop();
    if (!enabled || !hasNarration) return;
    // Wait one frame for streamed sections to be measured.
    const frame = window.requestAnimationFrame(() => void narrateVisibleSection());
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(transitionTimerRef.current);
      playbackGenerationRef.current += 1;
      speakingRef.current = false;
      stop();
    };
  }, [enabled, hasNarration, narrateVisibleSection, pathname, stop]);

  useEffect(() => {
    // Warm scripts only when narration is enabled and streamed content exists.
    if (!enabled || !hasNarration) return;

    const sections = Array.from(
      document.querySelectorAll<HTMLElement>(':is(main, #main-content) [data-scroll-narration]'),
    ).filter((section) => section.dataset.narrationDisabled !== 'true');

    const preload = (section: HTMLElement) => {
      const text = narrationFor(section);
      const src = narrationSourceFor(section);
      // Only preload existing same-origin recordings. Generated speech must
      // not invoke an unconfigured provider merely because a page is viewed.
      if (text && src && (!navigator.userActivation || navigator.userActivation.hasBeenActive))
        void prepare(text, {
          src,
          voice: narrationVoiceFor(section),
          style: narrationStyleFor(section),
          rate: narrationRateFor(section),
          allowBrowserFallback: true,
        });
    };

    // Warm the opening experience immediately. A section may become dominant
    // before an observer callback runs on fast mobile scrolls.
    sections.slice(0, 3).forEach(preload);

    if (!('IntersectionObserver' in window)) {
      sections.slice(0, 2).forEach(preload);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          preload(entry.target as HTMLElement);
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: '85% 0px', threshold: 0.01 },
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [enabled, hasNarration, pathname, prepare]);

  useEffect(() => {
    let timer = 0;
    const synchronizeNarrationToScroll = () => {
      if (!enabled) return;
      window.clearTimeout(timer);
      quietUntilRef.current = Math.max(quietUntilRef.current, Date.now() + SCROLL_SETTLE_MS);
      // Wait until scrolling settles so adjacent section scripts never fire
      // over one another during a fast swipe.
      timer = window.setTimeout(() => {
        const current = lastNarrationRef.current?.section;
        const visible = mostVisiblePageSection();
        if (visible && visible === current) return;
        if (speakingRef.current && current) {
          // Speech is timed to the page. While the speaking section is
          // still partly on screen in the gap between sections, let it
          // finish; once a different section owns the screen — or the
          // speaking section has left it entirely — the old speech stops
          // instead of talking over the section the visitor is reading.
          if (!visible && sectionVisibleRatio(current) > 0) return;
          playbackGenerationRef.current += 1;
          speakingRef.current = false;
          pendingRef.current = null;
          lastNarrationRef.current = null;
          stop();
          quietUntilRef.current = Date.now() + SECTION_PAUSE_MS;
          if (visible) {
            window.clearTimeout(transitionTimerRef.current);
            transitionTimerRef.current = window.setTimeout(
              () => continueRef.current(), Math.max(0, quietUntilRef.current - Date.now()),
            );
          }
          return;
        }
        if (!visible) return;
        void narrateVisibleSection();
      }, Math.max(SCROLL_SETTLE_MS, quietUntilRef.current - Date.now()));
    };

    window.addEventListener('scroll', synchronizeNarrationToScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', synchronizeNarrationToScroll);
      window.clearTimeout(timer);
    };
  }, [enabled, narrateVisibleSection, stop]);

  useEffect(() => {
    if (!enabled) return;

    // Browsers require a user gesture before audible playback. Register the
    // unlock listener immediately, before the first autoplay attempt settles,
    // so the visitor's first ordinary touch used to begin scrolling also
    // starts narration. The floating speaker remains a stop/replay control,
    // but it is never required to start the guided page experience.
    let retrying = false;
    let unlocked = false;
    const beginFromNaturalInteraction = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-page-narrator-control]')) return;
      if (retrying || unlocked) return;
      retrying = true;
      setNotice(null);
      void narrateVisibleSection()
        .then((started) => {
          unlocked = started;
        })
        .finally(() => {
          retrying = false;
        });
    };

    window.addEventListener('pointerdown', beginFromNaturalInteraction, {
      capture: true,
    });
    window.addEventListener('touchstart', beginFromNaturalInteraction, {
      capture: true,
      passive: true,
    });
    window.addEventListener('keydown', beginFromNaturalInteraction, {
      capture: true,
    });

    return () => {
      window.removeEventListener('pointerdown', beginFromNaturalInteraction, true);
      window.removeEventListener('touchstart', beginFromNaturalInteraction, true);
      window.removeEventListener('keydown', beginFromNaturalInteraction, true);
    };
  }, [enabled, narrateVisibleSection]);

  const needsPlaybackGesture = notice === NARRATION_GESTURE_NOTICE;
  const toggle = () => {
    if (enabled && needsPlaybackGesture) {
      setNotice(null);
      void narrateVisibleSection(true);
      return;
    }
    if (enabled) {
      setEnabled(false);
      setNotice(null);
      try { window.localStorage.setItem(NARRATION_PREFERENCE_KEY, 'off'); } catch { /* Session-only preference. */ }
      stop();
      return;
    }

    setNotice(null);
    try { window.localStorage.setItem(NARRATION_PREFERENCE_KEY, 'on'); } catch { /* Session-only preference. */ }
    setEnabled(true);
  };

  // The Bookkeeping hero is a dense, full-width informational graphic. Keep
  // the floating narrator from covering its instructor, benefits, or pathway copy.
  if (pathname === '/programs/bookkeeping' || !hasNarration) return null;

  const controls = (
    <div
      data-public-video-overlay={videoDock ? undefined : ''}
      className={videoDock ? 'relative z-[80]' : 'fixed bottom-4 left-3 z-[80] sm:bottom-6 sm:left-6'}
    >
      <button
        data-page-narrator-control
        type="button"
        onClick={toggle}
        aria-pressed={enabled && !needsPlaybackGesture}
        aria-label={
          enabled && !needsPlaybackGesture ? 'Stop page narration' : 'Play narration for this section'
        }
        title={enabled && !needsPlaybackGesture ? 'Stop narration' : 'Play section narration'}
        className={`inline-flex h-12 w-12 min-h-0 min-w-0 touch-manipulation items-center justify-center rounded-full border-2 border-white p-0 text-white shadow-xl transition active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 ${
          enabled && !needsPlaybackGesture ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-blue-700 hover:bg-blue-800'
        }`}
        style={{ minHeight: '3rem', minWidth: '3rem', padding: 0 }}
      >
        {enabled && !needsPlaybackGesture ? (
          <VolumeX className="h-5 w-5" aria-hidden="true" />
        ) : (
          <Volume2 className="h-5 w-5" aria-hidden="true" />
        )}
        <span className="sr-only">
          {enabled && !needsPlaybackGesture ? 'Stop narration' : 'Play narration'}
        </span>
      </button>
      {notice && enabled && !noticeDismissed ? (
        <div
          role="status"
          className="mt-2 flex max-w-[min(15rem,calc(100vw-5rem))] items-start gap-2 rounded-lg bg-white px-3 py-2 text-xs font-bold leading-5 text-slate-800 shadow-lg"
        >
          <span>{notice}</span>
          <button
            type="button"
            data-page-narrator-control
            aria-label="Dismiss narration notice"
            onClick={() => setNoticeDismissed(true)}
            className="shrink-0 rounded p-1 focus-visible:outline focus-visible:outline-2"
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
  return videoDockPending ? null : videoDock ? createPortal(controls, videoDock) : controls;
}
