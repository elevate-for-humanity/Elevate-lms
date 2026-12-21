'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import NarratedShopTour from '@/components/partners/NarratedShopTour';
import { ChevronLeft, ChevronRight, ExternalLink, PlayCircle } from 'lucide-react';

type MediaItem = {
  url: string;
  alt?: string;
  source?: string;
  type?: 'image' | 'video';
};

function normalizedUrl(value: string) {
  try {
    const url = new URL(value, 'https://www.elevateforhumanity.org');
    url.hash = '';
    return url.toString();
  } catch {
    return value.trim();
  }
}

export default function HostShopMediaCarousel({
  shopName,
  items,
  videoUrl,
  videoScript,
  compact = false,
  spacious = false,
  prioritizeLead = false,
}: {
  shopName: string;
  items: MediaItem[];
  videoUrl?: string;
  videoScript?: string;
  compact?: boolean;
  spacious?: boolean;
  prioritizeLead?: boolean;
}) {
  const media = useMemo(() => {
    const candidates = items.filter((item) => item.type !== 'video');
    const seen = new Set<string>();
    return candidates.filter((item) => {
      if (!item?.url) return false;
      const key = normalizedUrl(item.url);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [items]);
  const [index, setIndex] = useState(0);
  const [loadedUrls, setLoadedUrls] = useState<Set<string>>(() => new Set());
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const [lastLoadedUrl, setLastLoadedUrl] = useState<string>();
  const [playing, setPlaying] = useState(true);
  const [hydrated, setHydrated] = useState(false);
  const [tourReady, setTourReady] = useState(false);
  // WebKit can request media even with preload="none". Keep optional tours
  // outside the document load path unless the visitor requests one early.
  useEffect(() => {
    if (!videoUrl) return;
    const showPlayer = () => setTourReady(true);
    if (document.readyState === 'complete') {
      showPlayer();
      return;
    }
    window.addEventListener('load', showPlayer, { once: true });
    return () => window.removeEventListener('load', showPlayer);
  }, [videoUrl]);
  // The initial action depends on motion preferences. Until those are known,
  // presenting "Pause" can turn an early pause request into a play request.
  const playbackLabel = !hydrated ? 'Loading slideshow' : playing ? 'Pause slideshow' : 'Play slideshow';
  // Honor the visitor's motion preference without preventing manual navigation.
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const applyPreference = () => {
      if (preference.matches) setPlaying(false);
    };
    applyPreference();
    setHydrated(true);
    preference.addEventListener('change', applyPreference);
    return () => preference.removeEventListener('change', applyPreference);
  }, []);
  const containerRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  const [videoPlaying, setVideoPlaying] = useState(false);
  useEffect(() => setVideoPlaying(false), [index]);
  useEffect(() => {
    if (!inView || !playing || hovered || videoPlaying || media.length < 2) return;
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % media.length),
      5000,
    );
    return () => window.clearInterval(timer);
  }, [inView, playing, hovered, videoPlaying, media, index]);

  const requestedUrl = media[Math.min(index, media.length - 1)]?.url;
  useEffect(() => {
    if (requestedUrl && loadedUrls.has(requestedUrl) && !failedUrls.has(requestedUrl))
      setLastLoadedUrl(requestedUrl);
  }, [requestedUrl, loadedUrls, failedUrls]);

  if (!media.length && !videoUrl) return null;
  const safeIndex = Math.min(index, media.length - 1);
  const requested = media[safeIndex] ?? { url: '', alt: shopName };
  // Keep a decoded shop photo on screen while the next photo downloads.
  const active =
    loadedUrls.has(requested.url) && !failedUrls.has(requested.url)
      ? requested
      : (media.find((item) => item.url === lastLoadedUrl && !failedUrls.has(item.url)) ??
        media.find((item) => !failedUrls.has(item.url)) ??
        requested);
  const displayIndex = media.indexOf(active);
  const previous = () => setIndex((current) => (current - 1 + media.length) % media.length);
  const next = () => setIndex((current) => (current + 1) % media.length);

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={(event) => {
        // Keep keyboard focus on gallery navigation motion-safe, but never
        // change playback before the Play/Pause button's own click toggles it.
        // Some touch/browser focus sequences mark the toggle as focus-visible.
        if (
          event.target.matches(':focus-visible') &&
          !event.target.closest('button[aria-label="Pause slideshow"], button[aria-label="Play slideshow"]')
        ) setPlaying(false);
      }}
      className={
        compact
          ? 'w-full min-w-0 overflow-hidden bg-white'
          : 'mx-auto w-full max-w-[480px] min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg sm:rounded-3xl'
      }
    >
      {media.length ? (
        <div
          className={`relative flex w-full items-center justify-center overflow-hidden bg-slate-950 ${spacious ? 'aspect-[16/10]' : compact ? 'aspect-[16/10]' : 'aspect-[16/10] max-h-[300px] sm:max-h-[320px]'} `}
        >
          {active.type === 'video' ? (
            <video
              key={active.url}
              src={active.url}
              controls
              playsInline
              preload="none"
              onPlay={() => setVideoPlaying(true)}
              onPause={() => setVideoPlaying(false)}
              onEnded={() => setVideoPlaying(false)}
              onError={() => setVideoPlaying(false)}
              className="host-shop-media-enter mx-auto h-auto w-auto max-h-[240px] object-scale-down bg-black sm:max-h-[320px]"
              style={{ maxWidth: 'min(100%, 480px)' }}
              aria-label={active.alt || `${shopName} video`}
            />
          ) : (
            <>
              {media.map((item, itemIndex) =>
                itemIndex === safeIndex ||
                (inView && playing && itemIndex === (safeIndex + 1) % media.length) ||
                item.url === active.url ? (
                  <Image
                    key={item.url}
                    src={item.url}
                    fill
                    unoptimized={!item.url.startsWith('/')}
                    sizes={
                      spacious
                        ? '(max-width: 767px) 100vw, 560px'
                        : compact
                          ? '(max-width: 767px) 100vw, (max-width: 1279px) 50vw, 400px'
                          : '(max-width: 640px) 90vw, 480px'
                    }
                    alt={item.alt || `${shopName} promotional image`}
                    aria-hidden={item.url !== active.url}
                    className={`absolute inset-0 h-full w-full object-contain object-center transition-opacity duration-300 motion-reduce:transition-none`}
                    style={{
                      opacity: item.url === active.url && !failedUrls.has(item.url) ? 1 : 0,
                    }}
                    loading={itemIndex === 0 && prioritizeLead ? 'eager' : 'lazy'}
                    decoding="async"
                    fetchPriority={itemIndex === 0 && prioritizeLead ? 'high' : 'auto'}
                    onLoad={() => {
                      setLoadedUrls((current) => new Set(current).add(item.url));
                      if (item.url === requested.url || !lastLoadedUrl) setLastLoadedUrl(item.url);
                    }}
                    onError={() => setFailedUrls((current) => new Set(current).add(item.url))}
                  />
                ) : null,
              )}
              {media.every((item) => failedUrls.has(item.url)) ? (
                <p className="relative px-6 text-center text-sm text-white" role="status">
                  The shop photos could not load. Please use the shop website link below to view its
                  portfolio.
                </p>
              ) : null}
            </>
          )}
          {active.type === 'video' ? (
            <div className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/75 px-3 py-1.5 text-xs font-black text-white">
              <span className="inline-flex items-center gap-1.5">
                <PlayCircle className="h-4 w-4" /> Video
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
      {active.alt?.startsWith('Representative') ? (
        <p className="border-t border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
          Representative training image
        </p>
      ) : null}
      {compact && media.length > 1 ? (
        <div className="grid grid-cols-3 border-t border-slate-200 text-xs font-bold">
          <button
            type="button"
            onClick={previous}
            disabled={!hydrated}
            aria-label="Previous image"
            className="min-h-11 p-0 text-xs"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => setPlaying((current) => !current)}
            disabled={!hydrated}
            aria-label={playbackLabel}
            className="min-h-11 p-0 text-xs"
          >
            {!hydrated ? 'Loading' : playing ? 'Pause' : 'Play'} · {displayIndex + 1}/{media.length}
          </button>
          <button
            type="button"
            onClick={next}
            disabled={!hydrated}
            aria-label="Next image"
            className="min-h-11 p-0 text-xs"
          >
            ›
          </button>
        </div>
      ) : media.length > 1 ? (
        <div className="flex w-full items-center justify-between gap-4 border-t border-slate-200 bg-white px-4 py-2">
          <button
            type="button"
            onClick={previous}
            disabled={!hydrated}
            aria-label="Previous image"
            className="flex h-11 w-11 shrink-0 p-0 items-center justify-center rounded-full bg-slate-100 text-slate-900 ring-1 ring-slate-300 hover:bg-slate-200"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <span className="text-sm font-medium text-slate-600" aria-live="polite">
            {displayIndex + 1} of {media.length}
          </span>
          <button
            type="button"
            onClick={next}
            disabled={!hydrated}
            aria-label="Next image"
            className="flex h-11 w-11 shrink-0 p-0 items-center justify-center rounded-full bg-slate-100 text-slate-900 ring-1 ring-slate-300 hover:bg-slate-200"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      ) : null}
      {videoUrl ? (
        <div className="border-t border-slate-200 bg-slate-950 p-4">
          <p className="mb-3 flex items-center gap-2 text-base font-black text-white"><PlayCircle aria-hidden="true" className="h-6 w-6 shrink-0" />Watch the {shopName} shop tour</p>
          {!tourReady ? (
            <button type="button" onClick={() => setTourReady(true)} className="inline-block py-3 text-white underline">
              Open {shopName} tour video
            </button>
          ) : videoScript ? (
            <NarratedShopTour
              src={videoUrl}
              script={videoScript}
              shopName={shopName}
              onPlaybackChange={setVideoPlaying}
            />
          ) : (
            <video
              src={videoUrl}
              controls
              playsInline
              preload="none"
              onPlay={() => setVideoPlaying(true)}
              onPause={() => setVideoPlaying(false)}
              onEnded={() => setVideoPlaying(false)}
              className="mx-auto block h-auto max-h-[320px] w-auto max-w-full object-contain"
              aria-label={`${shopName} shop video`}
            />
          )}
        </div>
      ) : null}
      {!compact ? (
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
          {media.length > 1 ? (
            <button
              type="button"
              onClick={() => setPlaying((current) => !current)}
              disabled={!hydrated}
              className="min-h-11 p-0 text-sm font-bold text-slate-900"
              aria-label={playbackLabel}
            >
              {playbackLabel}
            </button>
          ) : null}
          <span>
            {media.length > 1
              ? `${displayIndex + 1} of ${media.length}`
              : active.alt?.startsWith('Representative')
                ? 'Representative training image'
                : 'Shop portfolio'}
          </span>
          {active.source ? (
            <a
              href={active.source}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-slate-900 hover:underline"
            >
              Media source <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
        </div>
      ) : null}
      <style jsx>{`
        .host-shop-media-enter {
          animation: host-shop-media-fade 650ms ease-out both;
          transform-origin: center;
        }
        @keyframes host-shop-media-fade {
          from {
            opacity: 0;
            transform: scale(1.025);
          }
          to {
            opacity: 1;
            transform: scale(1);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .host-shop-media-enter {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}
