'use client';

import { useEffect, useRef, useState } from 'react';
import { Play, X, Pause, RotateCcw, ArrowRight } from 'lucide-react';
import { useNaturalVoice } from '@/components/voice/useNaturalVoice';
import { visitorStory } from './visitor-story';

export default function VisitorCommercial({ path }: { path: string }) {
  const story = visitorStory(path);
  const dialog = useRef<HTMLDialogElement>(null);
  const { play, stop, isLoading } = useNaturalVoice();
  const [slide, setSlide] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [ended, setEnded] = useState(false);
  const [silent, setSilent] = useState(false);
  const [heading, setHeading] = useState('');
  const line = slide === null ? undefined : story?.lines[slide];

  useEffect(() => {
    if (!line || paused || ended) return;
    let active = true;
    let timer: number | undefined;
    const advance = () => {
      if (!active) return;
      if (slide === 2) setEnded(true);
      else setSlide((i) => (i === null ? null : i + 1));
    };
    const captionsOnly = () => {
      if (!active || timer !== undefined) return;
      setSilent(true);
      timer = window.setTimeout(advance, Math.max(4000, line.split(/\s+/).length * 390));
    };
    if (silent) captionsOnly();
    else
      void play(line, {
        style: 'commercial',
        onEnded: advance,
        onError: captionsOnly,
        onPlaybackBlocked: captionsOnly,
      }).then((ok) => {
        if (!ok) captionsOnly();
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
      stop();
    };
  }, [line, slide, paused, ended, silent, play, stop]);

  if (!story) return null;
  const close = () => {
    stop();
    setSlide(null);
    dialog.current?.close();
  };
  const open = () => {
    setHeading(
      document.querySelector('#main-content h1')?.textContent?.trim().slice(0, 95) || story.topic,
    );
    setSilent(false);
    setPaused(false);
    setEnded(false);
    setSlide(0);
    dialog.current?.showModal();
  };
  const photo = '/images/pages/' + story.photos[slide ?? 0] + '.webp';
  return (
    <div className="platform-chrome">
      <div className="flex justify-center bg-slate-950 px-3">
        <button
          type="button"
          onClick={open}
          aria-haspopup="dialog"
          className="inline-flex min-h-11 items-center gap-2 px-2 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-white"
        >
          <Play size={15} fill="currentColor" aria-hidden="true" /> Watch a quick guide
          <span className="text-slate-300">· {story.topic}</span>
        </button>
      </div>
      <dialog
        ref={dialog}
        aria-label="Elevate video guide"
        data-visitor-commercial=""
        onCancel={close}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,720px)] overflow-auto rounded-2xl border-0 bg-slate-950 p-0 text-white backdrop:bg-slate-950/80"
      >
        {slide !== null && (
          <>
            <div className="relative isolate flex w-full min-w-0 min-h-56 sm:aspect-video flex-col justify-between overflow-hidden bg-slate-900">
              <div
                key={photo}
                aria-hidden="true"
                className="absolute inset-0 -z-20 bg-cover bg-center"
                style={{ backgroundImage: 'url(' + photo + ')' }}
              />
              {slide === 0 &&
                story.film &&
                !paused &&
                !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches && (
                  <video
                    aria-hidden="true"
                    poster={photo}
                    src={'/videos/' + story.film + '.mp4'}
                    muted
                    autoPlay
                    loop
                    playsInline
                    className="absolute inset-0 -z-10 h-full w-full object-cover"
                  />
                )}
              <div className="flex items-center justify-between bg-gradient-to-b from-black/85 to-transparent p-4 pb-10">
                <span className="text-xs font-bold uppercase tracking-widest text-white">
                  Elevate for Humanity
                </span>
                <button
                  type="button"
                  onClick={close}
                  className="rounded-full bg-black/70 p-3 text-white"
                  aria-label="Close video guide"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="bg-gradient-to-t from-slate-950 to-transparent px-6 pb-3 pt-12">
                <p className="text-xs font-semibold uppercase tracking-widest text-white">
                  {story.topic} · {slide + 1} / 3
                </p>
                <p className="mt-1 text-2xl font-bold leading-tight text-white sm:text-3xl">
                  {heading}
                </p>
              </div>
            </div>
            <div className="px-6 pb-6 pt-3">
              <div className="mb-4 flex gap-2" aria-hidden="true">
                {story.lines.map((item, i) => (
                  <span
                    key={item}
                    className={'h-1 flex-1 rounded ' + (i <= slide ? 'bg-red-500' : 'bg-slate-600')}
                  />
                ))}
              </div>
              <p className="min-h-20 text-lg leading-snug text-white" aria-live="polite">
                {line}
              </p>
              {silent && (
                <p role="status" className="mt-1 text-sm text-slate-300">
                  Voice unavailable. Captions are on.
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center gap-2 font-bold text-white"
                  onClick={() => {
                    if (ended) {
                      setSlide(0);
                      setEnded(false);
                      setSilent(false);
                    } else setPaused(!paused);
                  }}
                >
                  {ended ? (
                    <RotateCcw size={18} />
                  ) : paused ? (
                    <Play size={18} />
                  ) : (
                    <Pause size={18} />
                  )}
                  {ended ? 'Replay' : paused ? 'Resume' : isLoading ? 'Pause narration' : 'Pause'}
                </button>
                <a
                  href={story.href}
                  onClick={close}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-4 py-3 font-bold text-slate-950"
                >
                  {story.action} <ArrowRight size={17} />
                </a>
              </div>
              <details className="mt-4 text-sm text-slate-200">
                <summary className="cursor-pointer">Read transcript</summary>
                <p className="pt-2 text-slate-200">{story.lines.join(' ')}</p>
              </details>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
