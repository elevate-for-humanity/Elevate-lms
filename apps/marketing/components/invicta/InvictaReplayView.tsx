'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assemblePreviewDocument,
  buildReplayStages,
  extractHeadline,
  replayFurthestReadyStageIndex,
  replayRevealedText,
  replayStageComplete,
  type HandsOnEdit,
  type ReplayFeedData,
} from '@/lib/invicta/replay';
import { useResolvedPreviewUrl } from './PreviewFrame';

/**
 * InvictaReplayView — the Studio's two-pane REPLAY demonstration
 * (owner spec, Dec 28, 2026): on the left, the coding as it is
 * written; on the right, the page visibly building from that code.
 *
 * It is a DEMONSTRATION, paced for understanding, not a log dump:
 * the job's real stages land one at a time — what the customer asked
 * for (typed out), the plan in plain words, then each part of the
 * page written line by line at a readable pace while the right side
 * assembles the same part — and only then the finished page, served
 * by the product's own preview. Labels are plain words throughout.
 *
 * Below the panes, the hands-on moment: the customer types a new
 * headline or picks a color and watches their own page change on
 * the right — on a try-it copy, plainly labeled; the finished page
 * itself is changed by directing a follow-up job in chat.
 *
 * Data is the job's real record via the replay feed; `feedFetcher`
 * is injectable for tests, mirroring InvictaLiveView.
 */

type FeedFetcher = (runId: string) => Promise<ReplayFeedData>;

async function defaultFeedFetcher(runId: string): Promise<ReplayFeedData> {
  const response = await fetch(`/api/apps/invicta/jobs/${runId}/replay`, { cache: 'no-store' });
  if (!response.ok) throw new Error('replay feed failed');
  return (await response.json()) as ReplayFeedData;
}

const ACCENTS = ['#b91c1c', '#1d4ed8', '#047857', '#b45309', '#6d28d9'];

export function InvictaReplayView({
  runId,
  feedFetcher = defaultFeedFetcher,
}: {
  runId: string;
  feedFetcher?: FeedFetcher;
}) {
  const [feed, setFeed] = useState<ReplayFeedData | null>(null);
  // The finished page's URL, resolved through the preview backup
  // path: the primary preview route is probed and the identical
  // route on the LMS service serves instead when the primary is
  // unhealthy — automatically, with no visible seam (PreviewFrame).
  const resolvedPreviewUrl = useResolvedPreviewUrl(feed?.run.previewUrl ?? null);
  const [loadError, setLoadError] = useState(false);
  const [stageId, setStageId] = useState<string>('goal');
  const [stageStartedAt, setStageStartedAt] = useState<number>(() => Date.now());
  const [now, setNow] = useState<number>(() => Date.now());
  const [paused, setPaused] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [edit, setEdit] = useState<HandsOnEdit>({});
  const pausedAtRef = useRef<number | null>(null);
  const pauseAccumRef = useRef(0);

  const load = useCallback(async () => {
    try {
      const next = await feedFetcher(runId);
      setFeed(next);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [feedFetcher, runId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!feed || feed.terminal) return;
    const timer = window.setInterval(() => void load(), 2500);
    return () => window.clearInterval(timer);
  }, [feed, load]);

  const stages = useMemo(() => (feed ? buildReplayStages(feed) : []), [feed]);
  const stageIndex = Math.max(
    0,
    stages.findIndex((s) => s.id === stageId),
  );
  const stage = stages[stageIndex] ?? null;
  // Skipping is a fast-forward through work that EXISTS, never a
  // claim about work that does not: the panes may jump only as far
  // as the furthest stage whose underlying work has actually
  // happened. Before this bound, "Skip to the finished page"
  // presented the finished-page stage — every step marked complete,
  // "Your job is finished" — while the job was still planning
  // (Dec 28, 2026 walk). A stage beyond the furthest ready one is
  // never shown, never marked done, and the finished page is
  // presented only when the result stage itself is ready.
  const furthestReadyIndex = replayFurthestReadyStageIndex(stages);
  const viewIndex = skipped ? Math.max(stageIndex, furthestReadyIndex) : stageIndex;
  const shownStage = stages[viewIndex] ?? stage;
  const elapsed = stage ? now - stageStartedAt - pauseAccumRef.current : 0;
  const stageComplete = stage ? replayStageComplete(stage, elapsed) : false;
  const presenting = !skipped && Boolean(stage) && !(stageIndex >= stages.length - 1 && stageComplete);

  // The demonstration clock: tick while presenting; advance only
  // when the current stage has fully landed AND the next stage's
  // work actually exists (a live job's next part may not be written
  // yet — the view waits truthfully instead of skipping ahead).
  useEffect(() => {
    if (!presenting || paused) return;
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [presenting, paused]);

  useEffect(() => {
    if (!stage || paused || skipped) return;
    if (!replayStageComplete(stage, Date.now() - stageStartedAt - pauseAccumRef.current)) return;
    const next = stages[stageIndex + 1];
    if (next && next.ready) {
      setStageId(next.id);
      setStageStartedAt(Date.now());
      pauseAccumRef.current = 0;
    }
  }, [now, stage, stages, stageIndex, paused, skipped, stageStartedAt]);

  const togglePause = () => {
    if (paused) {
      if (pausedAtRef.current) pauseAccumRef.current += Date.now() - pausedAtRef.current;
      pausedAtRef.current = null;
      setPaused(false);
      setNow(Date.now());
    } else {
      pausedAtRef.current = Date.now();
      setPaused(true);
    }
  };

  const restart = () => {
    setSkipped(false);
    setStageId('goal');
    setStageStartedAt(Date.now());
    pauseAccumRef.current = 0;
    pausedAtRef.current = null;
    setPaused(false);
    setNow(Date.now());
  };

  if (loadError && !feed) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-2)] p-4 text-[13px] text-[var(--muted)]">
        The replay could not be loaded for this job.
      </div>
    );
  }
  if (!feed || !stage) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-2)] p-4 text-[13px] text-[var(--muted)]">
        Loading the replay…
      </div>
    );
  }

  const landedPaths = new Set<string>();
  stages.forEach((s, i) => {
    if (
      s.kind === 'file' &&
      s.filePath &&
      (i < viewIndex || (i === viewIndex && (skipped ? s.ready : stageComplete)))
    ) {
      landedPaths.add(s.filePath);
    }
  });
  const entryPath =
    feed.previewFile ?? feed.files.find((f) => f.path.toLowerCase().endsWith('.html'))?.path ?? feed.files[0]?.path ?? null;
  const handsOnActive = Boolean(edit.headline || edit.accent);
  const finalDoc = entryPath ? assemblePreviewDocument(feed.files, entryPath) : null;
  const handsOnDoc = entryPath ? assemblePreviewDocument(feed.files, entryPath, undefined, edit) : null;
  const assemblingDoc =
    entryPath && landedPaths.size > 0 ? assemblePreviewDocument(feed.files, entryPath, landedPaths) : null;
  // The finished page is presented only when the view stands on
  // the result stage AND that stage is ready — the job has staged
  // or completed and a real preview exists. Standing on the result
  // stage any earlier (the old skip behavior) presented a finished
  // product the job had not produced.
  const showFinal = Boolean(shownStage && shownStage.kind === 'result' && shownStage.ready);
  const currentHeadline = entryPath
    ? extractHeadline(feed.files.find((f) => f.path === entryPath)?.content ?? '')
    : null;

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-[var(--foreground)]">Watch it build — the replay</p>
        <div className="flex flex-wrap gap-1.5">
          {presenting ? (
            <button
              type="button"
              onClick={togglePause}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[12px] font-semibold text-[var(--foreground)]"
            >
              {paused ? 'Keep going' : 'Pause'}
            </button>
          ) : null}
          {!skipped && furthestReadyIndex > stageIndex ? (
            <button
              type="button"
              onClick={() => setSkipped(true)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[12px] font-semibold text-[var(--foreground)]"
            >
              {stages[stages.length - 1]?.ready ? 'Skip to the finished page' : 'Skip ahead'}
            </button>
          ) : null}
          {skipped || (stageIndex >= stages.length - 1 && stageComplete) ? (
            <button
              type="button"
              onClick={restart}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[12px] font-semibold text-[var(--foreground)]"
            >
              Watch it again
            </button>
          ) : null}
        </div>
      </div>

      {/* The steps, landing one at a time. */}
      <ol className="mt-3 flex flex-wrap gap-1.5" aria-label="Steps of the build">
        {stages.map((s, i) => {
          // A step reads 'done' only when the view has genuinely
          // passed it (or it is the current stage and its reveal
          // has landed). A skip never marks a step done — the steps
          // beyond the furthest ready stage stay 'next' on screen,
          // exactly as they stand in the job.
          const state = i < viewIndex || (i === viewIndex && !skipped && stageComplete)
            ? 'done'
            : i === viewIndex
              ? 'now'
              : 'next';
          return (
            <li
              key={s.id}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                state === 'done'
                  ? 'bg-emerald-100 text-emerald-900'
                  : state === 'now'
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'bg-[var(--surface)] text-[var(--muted)]'
              }`}
            >
              {state === 'done' ? '✓ ' : state === 'now' ? '● ' : '○ '}
              {s.title}
            </li>
          );
        })}
      </ol>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {/* LEFT — the coding. */}
        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
          <p className="border-b border-[var(--border)] px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-[var(--muted)]">
            The coding — written as you watch
          </p>
          <div className="p-3">
            <p className="text-sm font-semibold text-[var(--foreground)]">{shownStage?.title}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">{shownStage?.caption}</p>
            {shownStage?.kind === 'goal' ? (
              <blockquote className="mt-3 rounded-lg bg-[var(--surface-2)] p-3 text-sm leading-relaxed text-[var(--foreground)]">
                “{shownStage ? (skipped ? shownStage.revealText ?? '' : replayRevealedText(shownStage, elapsed)) : ''}”
              </blockquote>
            ) : null}
            {shownStage?.kind === 'file' ? (
              <>
                <p className="mt-3 font-mono text-[11px] text-[var(--muted)]">{shownStage?.filePath}</p>
                {shownStage?.revealText ? (
                  <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#0f172a] p-3 font-mono text-[11px] leading-relaxed text-emerald-100">
                    {skipped ? shownStage.revealText : replayRevealedText(shownStage, elapsed)}
                  </pre>
                ) : (
                  <p className="mt-2 text-[13px] text-[var(--muted)]">
                    This part is written in the workspace; its words are not part of this job&rsquo;s record.
                  </p>
                )}
              </>
            ) : null}
            {shownStage?.kind === 'verify' ? (
              <ul className="mt-3 space-y-1 text-[13px] text-[var(--foreground)]">
                {feed.files.map((f) => (
                  <li key={f.path}>✓ {f.label}</li>
                ))}
              </ul>
            ) : null}
            {shownStage?.kind === 'failed' ? (
              <p className="mt-3 rounded-lg bg-rose-50 p-3 text-[13px] leading-relaxed text-rose-900">
                Nothing here is called a finished product.
              </p>
            ) : null}
          </div>
        </div>

        {/* RIGHT — the page, building. */}
        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
          <p className="border-b border-[var(--border)] px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-[var(--muted)]">
            Your page — building on the right
          </p>
          <div className="p-3">
            {feed.files.length > 0 ? (
              <ul className="mb-3 space-y-1 text-[13px]">
                {feed.files.map((f) => {
                  const landed = landedPaths.has(f.path) || showFinal;
                  const writing = stage.kind === 'file' && stage.filePath === f.path && !skipped;
                  return (
                    <li key={f.path} className={landed ? 'text-[var(--foreground)]' : 'text-[var(--muted)]'}>
                      {landed ? '✓ ' : writing ? '● ' : '○ '}
                      {f.label}
                      {writing && !landed ? ' — being written now' : ''}
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-white">
              {handsOnActive && handsOnDoc ? (
                <iframe title="Your page with your try-it changes" srcDoc={handsOnDoc} sandbox="allow-scripts" className="h-80 w-full" />
              ) : showFinal && feed.run.previewUrl && !handsOnActive ? (
                resolvedPreviewUrl ? (
                  <iframe
                    title="Your finished page"
                    src={resolvedPreviewUrl}
                    sandbox="allow-scripts allow-popups"
                    className="h-80 w-full"
                  />
                ) : (
                  <div className="flex h-80 items-center justify-center p-6 text-center text-[13px] text-[var(--muted)]">
                    Opening your page…
                  </div>
                )
              ) : assemblingDoc ? (
                <iframe title="Your page, building" srcDoc={assemblingDoc} sandbox="allow-scripts" className="h-80 w-full" />
              ) : showFinal && finalDoc ? (
                <iframe title="Your finished page" srcDoc={finalDoc} sandbox="allow-scripts" className="h-80 w-full" />
              ) : (
                <div className="flex h-80 items-center justify-center p-6 text-center text-[13px] text-[var(--muted)]">
                  Nothing to show yet — the first part is still being written. It appears here as it lands.
                </div>
              )}
            </div>
            {showFinal && feed.run.previewUrl ? (
              <a
                href={resolvedPreviewUrl ?? feed.run.previewUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex rounded-full bg-[var(--foreground)] px-4 py-1.5 text-[13px] font-semibold text-[var(--background)]"
              >
                Open your page
              </a>
            ) : null}
          </div>
        </div>
      </div>

      {/* HANDS-ON — the customer's own turn. */}
      {finalDoc ? (
        <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
          <p className="text-sm font-semibold text-[var(--foreground)]">Your turn — try a change yourself</p>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">
            Type or pick below and watch your page change on the right. You are changing a try-it copy — your
            finished page stays exactly as the job built it. When you like a change, ask for it in the chat and
            the crew will rebuild it for real.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-56 flex-1 text-[12px] font-semibold text-[var(--foreground)]">
              Type a new headline
              <input
                type="text"
                value={edit.headline ?? ''}
                placeholder={currentHeadline ?? 'Type here and watch the page…'}
                onChange={(e) => setEdit((prev) => ({ ...prev, headline: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm font-normal text-[var(--foreground)]"
              />
            </label>
            <div>
              <p className="text-[12px] font-semibold text-[var(--foreground)]">Pick a color</p>
              <div className="mt-1 flex gap-1.5">
                {ACCENTS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Try the color ${color}`}
                    onClick={() => setEdit((prev) => ({ ...prev, accent: color }))}
                    className={`h-8 w-8 rounded-full border-2 ${edit.accent === color ? 'border-[var(--foreground)]' : 'border-transparent'}`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>
            {handsOnActive ? (
              <button
                type="button"
                onClick={() => setEdit({})}
                className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[12px] font-semibold text-[var(--foreground)]"
              >
                Undo my changes
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
