'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import UltraVideoPlayer from '@/components/video/UltraVideoPlayer';

interface EngagementReelSectionProps {
  heading: string;
  src: string;
  poster: string;
  title: string;
  caption: string;
  hashtags: string;
}

/**
 * EngagementReelSection - one vertical engagement reel on a program page.
 *
 * The reel plays inline in a true 9:16 frame (the source is 1080x1920, so
 * object-contain fills the frame exactly - no crop, no letterbox, no
 * distortion), with its social caption and hashtag block printed beneath it.
 *
 * Batch: the five Dec 20, 2026 engagement reels, one per program page.
 */
export default function EngagementReelSection({
  heading,
  src,
  poster,
  title,
  caption,
  hashtags,
}: EngagementReelSectionProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(false);

  // Optional social reels must not open a competing media request during
  // initial HTML parsing / hydration of the primary program film.
  useEffect(() => {
    const target = frame.current;
    if (!target) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: '200px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      aria-label={heading}
      className="border-t border-slate-200 bg-white px-4 py-12"
    >
      <div className="mx-auto max-w-3xl text-center">
        <h2 className="text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
          {heading}
        </h2>
        <div ref={frame} className="relative mx-auto mt-8 aspect-[9/16] w-full max-w-[360px]">
          {/* Keep the poster attached while the player mounts so scrolling into
              view cannot interrupt image loading or invalidate its DOM node. */}
          <Image
            src={poster}
            alt={title}
            fill
            sizes="(max-width: 360px) 100vw, 360px"
            className="pointer-events-none rounded-xl object-contain"
            loading="lazy"
          />
          {nearViewport && (
            <UltraVideoPlayer
              src={src}
              poster={poster}
              title={title}
              aspectRatio="auto"
              className="h-full w-full"
              showControls
              enableProgressTracking={false}
              enableResume={false}
              enablePiP={false}
              enableChapterSkip={false}
            />
          )}
        </div>
        <p className="mx-auto mt-6 max-w-2xl text-base leading-7 text-slate-700">
          {caption}
        </p>
        <p className="mx-auto mt-3 max-w-2xl text-sm font-semibold leading-6 text-slate-500">
          {hashtags}
        </p>
      </div>
    </section>
  );
}
