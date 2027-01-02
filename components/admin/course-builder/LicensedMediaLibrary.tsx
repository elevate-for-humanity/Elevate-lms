'use client';

import { useCallback, useEffect, useState } from 'react';
import { Film, Loader2, PlayCircle, RefreshCw, Search, Upload, X } from 'lucide-react';
import VideoUploadClient from '@/apps/admin/app/videos/upload/VideoUploadClient';

type StockCandidate = {
  provider: string;
  providerItemId: string;
  title: string;
  itemUrl: string;
  kind: 'video' | 'image';
  durationSeconds?: number;
  thumbnailUrl?: string;
  creatorName?: string;
};

type EnvatoSessionState = 'authenticated' | 'no_session' | 'not_authenticated' | 'not_configured' | 'service_error';

/**
 * Licensed stock, acquired server-side. Builders search and acquire here;
 * nobody opens envato.com or drives a browser session. The Envato
 * subscription is served through the login the platform already holds;
 * when that session cannot serve, the Pexels API fallback engages
 * automatically and the result says so — the fallback is never silent.
 */
function LicensedStockSearch({
  courseId,
  onAcquired,
}: {
  courseId: string;
  onAcquired: () => void;
}) {
  const [sessionState, setSessionState] = useState<EnvatoSessionState | null>(null);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<StockCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [acquiringId, setAcquiringId] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/admin/integrations/envato?action=status', {
          cache: 'no-store',
        });
        const data = await response.json().catch(() => ({}));
        if (!cancelled && response.ok) {
          setSessionState((data.connectionStatus as EnvatoSessionState) ?? null);
        }
      } catch {
        if (!cancelled) setSessionState('service_error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setNote('');
    try {
      const response = await fetch(
        `/api/admin/integrations/envato?action=search&q=${encodeURIComponent(q)}`,
        { cache: 'no-store' },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Licensed stock search failed');
      setCandidates((data.search?.candidates as StockCandidate[]) ?? []);
      setSessionState(
        (data.search?.channels?.envatoSession?.state as EnvatoSessionState) ?? sessionState,
      );
      if (!data.search?.candidates?.length) {
        setNote('No stock matches for that description yet. Try broader words for the scene.');
      }
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Licensed stock search failed');
    } finally {
      setSearching(false);
    }
  }, [query, sessionState]);

  const acquire = useCallback(
    async (input: { providerItemId?: string; channel?: 'envato' | 'pexels'; label: string }) => {
      const visualRequirement = query.trim();
      if (!visualRequirement) {
        setNote('Describe the scene first — the description is what gets licensed against.');
        return;
      }
      setAcquiringId(input.providerItemId ?? 'envato');
      setNote('');
      try {
        const response = await fetch('/api/admin/integrations/envato', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'acquire',
            courseId,
            sceneId: `builder:${(input.providerItemId ?? 'envato').slice(0, 60)}`,
            visualRequirement,
            providerItemId: input.providerItemId,
            channel: input.channel,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          const attempts = Array.isArray(data.attempts)
            ? data.attempts.map((a: { channel: string; outcome: string }) => `${a.channel}: ${a.outcome}`).join(' · ')
            : '';
          throw new Error(
            `No channel could acquire this scene${attempts ? ` (${attempts})` : ''}. Nothing was stored.`,
          );
        }
        const acquisition = data.acquisition as {
          channel: string;
          fallbackUsed: boolean;
          provider: string;
          providerItemId: string;
        };
        setNote(
          acquisition.fallbackUsed
            ? `Acquired via the ${acquisition.channel} fallback and stored in this course's licensed library. The primary channel could not serve it — see the channel status above.`
            : `Acquired via ${acquisition.channel} and stored in this course's licensed library.`,
        );
        onAcquired();
      } catch (error) {
        setNote(error instanceof Error ? error.message : 'Acquisition failed');
      } finally {
        setAcquiringId('');
      }
    },
    [courseId, onAcquired, query],
  );

  return (
    <div className="mt-5 rounded-2xl bg-white p-4 text-slate-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-black">Licensed stock — search &amp; acquire</h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Server-side acquisition under the platform&apos;s own licenses. The Envato subscription
            is served through the login the platform already holds; the Pexels library is the
            automatic fallback and is always reported when it serves an asset.
          </p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-xs font-black ${
            sessionState === 'authenticated'
              ? 'bg-emerald-100 text-emerald-800'
              : sessionState === null
                ? 'bg-slate-100 text-slate-600'
                : 'bg-amber-100 text-amber-900'
          }`}
        >
          Envato session:{' '}
          {sessionState === 'authenticated'
            ? 'live'
            : sessionState === null
              ? 'checking…'
              : sessionState.replaceAll('_', ' ')}
        </span>
      </div>

      {sessionState && sessionState !== 'authenticated' ? (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          The held Envato login is not serving right now (ENVATO_SESSION_NOT_AUTHENTICATED).
          Acquisitions continue through the Pexels fallback below — course building does not stop.
          The one step automation cannot do is a fresh sign-in to re-seed the held session:{' '}
          <a className="font-black underline" href="/studio/browser?provider=envato&signin=1">
            re-seed the Envato session
          </a>
          .
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <label className="flex min-w-64 flex-1 items-center gap-2 rounded-xl border border-slate-300 px-3">
          <Search className="h-4 w-4 text-slate-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void runSearch();
            }}
            placeholder="Describe the scene — e.g. chef dicing onions in a commercial kitchen"
            className="min-h-10 w-full outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() => void runSearch()}
          disabled={searching || !query.trim()}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2 font-black text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Search stock
        </button>
        <button
          type="button"
          onClick={() => void acquire({ channel: 'envato', label: 'Envato subscription' })}
          disabled={Boolean(acquiringId) || !query.trim()}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 font-black text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          {acquiringId === 'envato' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Acquire from Envato subscription
        </button>
      </div>

      {note ? (
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          {note}
        </div>
      ) : null}

      {candidates.length ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {candidates.map((candidate) => (
            <article
              key={`${candidate.provider}:${candidate.providerItemId}`}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50"
            >
              {candidate.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={candidate.thumbnailUrl}
                  alt={candidate.title}
                  className="aspect-video w-full bg-slate-900 object-cover"
                />
              ) : (
                <div className="flex aspect-video items-center justify-center bg-slate-900 text-slate-400">
                  <Film className="h-10 w-10" />
                </div>
              )}
              <div className="p-4">
                <h4 className="font-black">{candidate.title}</h4>
                <p className="mt-1 text-xs text-slate-500">
                  {candidate.provider} · {candidate.kind}
                  {candidate.durationSeconds ? ` · ${Math.round(candidate.durationSeconds)}s` : ''}
                  {candidate.creatorName ? ` · ${candidate.creatorName}` : ''}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void acquire({
                      providerItemId: candidate.providerItemId,
                      channel: 'pexels',
                      label: candidate.title,
                    })
                  }
                  disabled={Boolean(acquiringId)}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-black text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  {acquiringId === candidate.providerItemId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Acquire for this course
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type CourseVideo = {
  id: string;
  title: string;
  lesson_id?: string | null;
  storage_path: string;
  status?: string | null;
  asset_role?: string | null;
  created_at?: string | null;
  playbackUrl?: string | null;
  playbackError?:string|null;
};

export default function LicensedMediaLibrary({ courseId }: { courseId: string }) {
  const [videos, setVideos] = useState<CourseVideo[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!courseId) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(
        `/api/admin/course-builder?action=media-library&courseId=${encodeURIComponent(courseId)}`,
        { cache: 'no-store' },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Unable to load course media');
      const uploaded: CourseVideo[] = Array.isArray(data.videos) ? data.videos : [];
      setVideos(uploaded);
      // Generated films are durable artifacts in the current build, including B2.
      // Use the same authenticated, version-bound preview as the production pane.
      const buildsResponse = await fetch(
        '/api/admin/ultimate-course-builder?courseId=' + encodeURIComponent(courseId),
        { cache: 'no-store' },
      );
      const builds = await buildsResponse.json();
      if (!buildsResponse.ok)
        throw new Error(builds.error || 'Generated course media could not load');
      const buildId = builds.builds?.[0]?.id;
      if (buildId) {
        const savedResponse = await fetch(
          '/api/admin/ultimate-course-builder?view=checkpoints&buildId=' +
            encodeURIComponent(buildId),
          { cache: 'no-store' },
        );
        const saved = await savedResponse.json();
        if (!savedResponse.ok) throw new Error(saved.error || 'Saved course media could not load');
        const competencies: Array<{ id: string; title?: string }> =
          saved.build?.profile?.competencies ?? [];
        const generated: CourseVideo[] = (saved.build?.ultimate_lesson_builds ?? []).flatMap(
          (lesson: {
            id: string;
            competency_id: string;
            status: string;
            preview?: { videoUrl?: string; review?: { version: number } };
          }) =>
            lesson.preview?.videoUrl
              ? [
                  {
                    id: lesson.id,
                    title:
                      competencies.find((c) => c.id === lesson.competency_id)?.title ||
                      lesson.competency_id,
                    storage_path: '',
                    status: lesson.status,
                    asset_role: `Generated lesson · video version ${lesson.preview.review?.version ?? 'unverified'}`,
                    playbackUrl: lesson.preview.videoUrl,
                  },
                ]
              : [],
        );
        setVideos([...generated, ...uploaded]);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to load course media');
    } finally {
      setBusy(false);
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = videos.filter((video) =>
    video.title.toLowerCase().includes(query.trim().toLowerCase()),
  );

  if (!courseId) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
        Select a course before managing course media.
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-700 bg-slate-900 p-5 text-white shadow-xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-cyan-300">
            Course Media Library
          </p>
          <h2 className="mt-1 text-2xl font-black">Saved lesson renders and uploaded videos</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">
            This is the single media workspace for the selected course. Upload a real MP4, WebM, or
            QuickTime file, assign it to a lesson, and immediately see the stored asset here. Saved
            lesson renders use the same authenticated preview as the production workspace, including
            Backblaze B2 assets.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-600 px-4 py-3 font-black text-slate-100 hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Refresh library
          </button>
          <button
            type="button"
            onClick={() => setUploadOpen((value) => !value)}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-3 font-black text-slate-950 hover:bg-cyan-300"
          >
            {uploadOpen ? <X className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
            {uploadOpen ? 'Close upload' : 'Upload video'}
          </button>
        </div>
      </div>

      {message ? (
        <div className="mt-4 rounded-xl border border-amber-700 bg-amber-950/50 p-3 text-sm text-amber-100">
          {message}
        </div>
      ) : null}

      {uploadOpen ? (
        <div className="mt-5 rounded-2xl bg-white p-4 text-slate-950 sm:p-6">
          <div className="mb-4">
            <h3 className="font-black">Upload to this course</h3>
            <p className="mt-1 text-sm text-slate-600">
              The selected course is already attached. Choose the lesson, enter a title, and select
              the real video file.
            </p>
          </div>
          <VideoUploadClient
            key={courseId}
            initialCourseId={courseId}
            embedded
            onUploaded={() => {
              setMessage('Video uploaded and added to the course media library.');
              setUploadOpen(false);
              void load();
            }}
          />
        </div>
      ) : null}

      <LicensedStockSearch courseId={courseId} onAcquired={() => void load()} />

      <div className="mt-5 rounded-2xl bg-white p-4 text-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-black">Stored course videos</h3>
            <p className="text-sm text-slate-500">
              {videos.length} stored asset{videos.length === 1 ? '' : 's'} for this course.
            </p>
          </div>
          <label className="flex min-w-64 items-center gap-2 rounded-xl border border-slate-300 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search videos"
              className="min-h-10 w-full outline-none"
            />
          </label>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((video) => (
            <article
              key={video.id}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50"
            >
              {video.playbackUrl ? (
                <video
                  controls
                  preload="metadata"
                  className="aspect-video w-full bg-slate-950 object-contain"
                  src={video.playbackUrl}
                />
              ) : (
                <div className="flex aspect-video items-center justify-center bg-slate-900 text-slate-400">
                  <Film className="h-10 w-10" />
                </div>
              )}
              <div className="p-4">
                <h4 className="font-black">{video.title}</h4>
                {video.playbackError && <p role="alert" className="mt-2 text-sm text-amber-800">{video.playbackError}</p>}
                <p className="mt-1 text-xs text-slate-500">
                  {video.status ?? 'stored'} · {video.asset_role ?? 'lesson media'}
                </p>
                <p className="mt-1 break-all text-[11px] text-slate-400">
                  {video.lesson_id
                    ? `Lesson: ${video.lesson_id}`
                    : video.asset_role?.startsWith('Generated lesson')
                      ? 'Saved build artifact'
                      : 'No lesson assigned'}
                </p>
                {video.playbackUrl ? (
                  <a
                    href={video.playbackUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-flex items-center gap-1 text-xs font-black text-cyan-700 hover:text-cyan-900"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    Open video
                  </a>
                ) : null}
              </div>
            </article>
          ))}
          {!busy && !filtered.length ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 md:col-span-2 xl:col-span-3">
              {videos.length
                ? 'No stored videos match this search.'
                : 'No course videos have been uploaded yet. Use Upload video above.'}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
