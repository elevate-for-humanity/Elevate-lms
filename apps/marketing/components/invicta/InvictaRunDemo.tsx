'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Download, Pause, Play, RotateCcw } from 'lucide-react';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import { InvictaLiveView } from './InvictaLiveView';
import {
  DEMO_DURATION_SECONDS,
  DEMO_GOAL,
  DEMO_RUN_DATE_LABEL,
  DEMO_TRAIL,
  demoFeedAt,
} from './invicta-demo-run';

/**
 * Product-page demo (Dec 24, 2026): a recorded Invicta session,
 * split-screen. Left — the person using it: the app's job-direction
 * surface with the request in plain words (the user writes zero
 * code). Right — the coding, in the app's own live view, driven by
 * the recorded run's data through the same component and feed shape
 * a live job uses. Honestly labeled a recorded run, with
 * play/pause/scrub. The run data is a real documented repair —
 * see invicta-demo-run.ts for its provenance.
 */

const REPLAY_SPEED = 2; // replay-clock seconds per wall-clock second
const TICK_MS = 100;

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.min(DEMO_DURATION_SECONDS, Math.floor(totalSeconds)));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function InvictaRunDemo() {
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const elapsedRef = useRef(0);
  const playingRef = useRef(false);
  const startedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const finished = elapsed >= DEMO_DURATION_SECONDS;

  const setElapsedBoth = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(DEMO_DURATION_SECONDS, value));
    elapsedRef.current = clamped;
    setElapsed(clamped);
  }, []);

  const setPlayingBoth = useCallback((value: boolean) => {
    playingRef.current = value;
    setPlaying(value);
  }, []);

  // Replay clock.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!playingRef.current) return;
      const next = elapsedRef.current + (TICK_MS / 1000) * REPLAY_SPEED;
      if (next >= DEMO_DURATION_SECONDS) {
        setElapsedBoth(DEMO_DURATION_SECONDS);
        setPlayingBoth(false);
      } else {
        setElapsedBoth(next);
      }
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [setElapsedBoth, setPlayingBoth]);

  // Autoplay the first time the demo scrolls into view (unless the
  // visitor prefers reduced motion — then it waits for the button).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !startedRef.current) {
          startedRef.current = true;
          setPlayingBoth(true);
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, [setPlayingBoth]);

  // The live view reads the replay clock through this fetcher — the
  // same LiveFeed shape its live polling consumes.
  const feedFetcher = useCallback(async () => demoFeedAt(elapsedRef.current), []);

  const seek = useCallback(
    (value: number) => {
      startedRef.current = true;
      setElapsedBoth(value);
      // Remount the live view so its accumulated ledger matches the
      // seek point (the live component only ever appends events).
      setEpoch((current) => current + 1);
    },
    [setElapsedBoth],
  );

  const togglePlay = useCallback(() => {
    startedRef.current = true;
    if (playingRef.current) {
      setPlayingBoth(false);
    } else {
      if (elapsedRef.current >= DEMO_DURATION_SECONDS) seek(0);
      setPlayingBoth(true);
    }
  }, [seek, setPlayingBoth]);

  const restart = useCallback(() => {
    seek(0);
    setPlayingBoth(true);
  }, [seek, setPlayingBoth]);

  return (
    <div ref={rootRef}>
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause the recorded run' : 'Play the recorded run'}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-black text-slate-950 hover:bg-amber-400"
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {playing ? 'Pause' : finished ? 'Watch again' : 'Watch the run'}
        </button>
        <button
          type="button"
          onClick={restart}
          aria-label="Restart the recorded run"
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100"
        >
          <RotateCcw className="h-4 w-4" /> Restart
        </button>
        <label className="flex min-w-[180px] flex-1 items-center gap-3">
          <span className="sr-only">Scrub the recorded run</span>
          <input
            type="range"
            min={0}
            max={DEMO_DURATION_SECONDS}
            step={1}
            value={Math.floor(elapsed)}
            onChange={(event) => seek(Number(event.target.value))}
            className="w-full accent-amber-500"
          />
        </label>
        <span className="text-xs font-semibold tabular-nums text-slate-600">
          {formatClock(elapsed)} / {formatClock(DEMO_DURATION_SECONDS)}
        </span>
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900 ring-1 ring-amber-500/40">
          Recorded run · {DEMO_RUN_DATE_LABEL}
        </span>
      </div>

      {/* Split screen: direction (left) / coding (right) */}
      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <p className="text-xs font-black uppercase tracking-widest text-slate-500">
            The person using it
          </p>
          <section className="mt-2 rounded-2xl border border-neutral-200 bg-white p-4 text-left sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold text-neutral-900">Direct a job</h3>
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-black text-amber-900">
                You write zero code
              </span>
            </div>
            <p className="mt-1 text-sm text-neutral-600">
              Describe the outcome. Invicta plans the work, runs it in your workspace, and keeps a
              full step-and-event ledger you can inspect.
            </p>
            <div className="mt-3 rounded-lg border border-neutral-900 bg-neutral-50 px-3 py-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-neutral-900 bg-neutral-900" aria-hidden="true" />
                Studio build / repair
              </span>
              <span className="mt-1 block text-xs text-neutral-600">
                Code work in your workspace — 2 credits per job.
              </span>
            </div>
            <div
              className="mt-3 w-full whitespace-pre-wrap rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-base text-neutral-900"
              role="textbox"
              aria-readonly="true"
              aria-label="The job request, in plain words"
            >
              {DEMO_GOAL}
            </div>
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">
              Job submitted — the team is on it. Watch it happen on the right.
            </p>
            <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Drive it yourself — tap a step to jump to that moment
            </p>
            <ol className="mt-2 space-y-1">
              {DEMO_TRAIL.map((item) => {
                const reached = elapsed >= item.at;
                const isLast = DEMO_TRAIL[DEMO_TRAIL.length - 1] === item;
                return (
                  <li key={item.at}>
                    <button
                      type="button"
                      onClick={() => seek(item.at)}
                      aria-label={`Jump to: ${item.label}`}
                      className={`flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-sm transition hover:bg-amber-50 ${reached ? 'text-neutral-900' : 'text-neutral-400'}`}
                    >
                      <CheckCircle2
                        className={`mt-0.5 h-4 w-4 shrink-0 ${reached ? 'text-emerald-600' : 'text-neutral-300'}`}
                        aria-hidden="true"
                      />
                      <span className={reached && isLast ? 'font-semibold' : undefined}>{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>

        <div>
          <p className="text-xs font-black uppercase tracking-widest text-slate-500">
            The team coding it — live view
          </p>
          <div className="mt-2 text-left">
            <InvictaLiveView
              key={epoch}
              runId="recorded-run-2026-12-24-hvac-equipment"
              kind="studio"
              runStatus="executing"
              goal={DEMO_GOAL}
              feedFetcher={feedFetcher}
            />
          </div>
        </div>
      </div>

      {/* Closing frame: this run's actual result */}
      {finished && (
        <div className="mt-5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-4" role="status">
          <p className="text-sm font-semibold text-emerald-800">
            Done the first time — one pass, one file changed (+7/−1), every check green. That is this
            run&apos;s actual record: no second attempt, no patch-over.
          </p>
          <p className="mt-2 text-base font-black text-neutral-900">
            That was a real job. Now hand it yours.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <a
              href="/apps/invicta/play"
              className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-black text-white hover:bg-neutral-700"
            >
              Try it free — start your first job
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
            <a
              href="/apps/invicta#get-the-app"
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-900 bg-white px-4 py-2.5 text-sm font-black text-neutral-900 hover:bg-neutral-100"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download the app
            </a>
          </div>
          <p className="mt-2 text-xs font-semibold text-neutral-600">
            Free trial · {INVICTA_TRIAL.credits} build credits + {INVICTA_TRIAL.workCredits} Browser work credits, up to {INVICTA_TRIAL.days} days, whichever runs out first · no card to start.
          </p>
        </div>
      )}
      <p className="mt-4 text-xs leading-5 text-slate-500">
        A recorded run, replayed — timing is compressed, and every step, file, test result, and
        checker verdict shown is the run&apos;s real record. In the app, this same view streams
        live while your jobs run.
      </p>
    </div>
  );
}
