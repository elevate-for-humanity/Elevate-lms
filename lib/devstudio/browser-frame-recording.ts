import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { appendStudioRunEvent } from '@/lib/devstudio/studio-run';

/**
 * Browser frame recording for Invicta customer jobs (Dec 24, 2026).
 *
 * The studio browser service (services/studio-browser) has always
 * captured frames for its MJPEG stream, but capture ran only while a
 * viewer was attached and frames were never persisted. The service
 * now also RECORDS: with recording enabled on a session, frames are
 * captured on an interval and saved into the session owner's encrypted
 * file store (see services/studio-browser/frame-recorder.mjs).
 *
 * This module is the app-tier half. A customer browser job's agent
 * (apps/admin/app/api/admin/dev-studio/browser/agent) holds the
 * session id + per-session token in request memory; for runs bound to
 * a studio run (every Invicta customer browser job) it enables
 * recording on that session and, at each checkpoint and at settle,
 * syncs the recorded frames into the run's own record:
 *
 *   - bytes land in the private 'documents' storage bucket under
 *     invicta/browser-frames/{userId}/{runId}/ — the same bucket and
 *     per-user prefix pattern the dev-studio file routes use;
 *   - each frame is registered as a studio_run_artifacts row with
 *     artifact_type 'browser_frame', so the Invicta live feed can
 *     serve the run's owner short-lived signed URLs (the run lookup is
 *     id + user_id scoped, so another customer never sees them).
 *
 * Everything here is best-effort by contract: recording must never
 * fail, block, or slow a customer's browser job. Every function
 * swallows worker/storage errors and reports counts instead.
 */

export const BROWSER_FRAME_ARTIFACT_TYPE = 'browser_frame';
export const BROWSER_FRAMES_BUCKET = 'documents';
export const BROWSER_FRAMES_PREFIX = 'invicta/browser-frames';
/** Frames retained per run in the customer's library (even sample). */
export const MAX_SYNCED_FRAMES_PER_RUN = 240;
export const BROWSER_FRAME_RECORDING_INTERVAL_MS = 1_000;

export type BrowserFrameManifestEntry = {
  id: string;
  capturedAt: string;
  size: number;
};

export type BrowserRecordingManifest = {
  recording: boolean;
  available?: boolean;
  framesRecorded?: number;
  frames: BrowserFrameManifestEntry[];
};

function workerBase(workerUrl: string) {
  return workerUrl.replace(/\/+$/, '');
}

function frameStoragePath(userId: string, runId: string, frameId: string) {
  return `${BROWSER_FRAMES_PREFIX}/${userId}/${runId}/${frameId}.jpg`;
}

/**
 * Evenly sample a frame manifest down to at most `max` entries,
 * always keeping the first and the last frame, in capture order.
 * Pure — exported for tests.
 */
export function sampleFrameEntries(
  entries: BrowserFrameManifestEntry[],
  max: number = MAX_SYNCED_FRAMES_PER_RUN,
): BrowserFrameManifestEntry[] {
  const sorted = [...entries].sort((a, b) =>
    a.capturedAt < b.capturedAt ? -1 : a.capturedAt > b.capturedAt ? 1 : 0,
  );
  if (sorted.length <= max || max <= 0) return sorted;
  if (max === 1) return [sorted[sorted.length - 1]];
  const picked: BrowserFrameManifestEntry[] = [];
  const step = (sorted.length - 1) / (max - 1);
  for (let index = 0; index < max; index += 1) {
    picked.push(sorted[Math.round(index * step)]);
  }
  return picked;
}

/** Enable recording on a browser session. Never throws. */
export async function enableBrowserFrameRecording(input: {
  workerUrl: string;
  sessionId: string;
  sessionToken: string;
  intervalMs?: number;
}): Promise<boolean> {
  try {
    const response = await fetch(
      `${workerBase(input.workerUrl)}/sessions/${encodeURIComponent(input.sessionId)}/recording`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.sessionToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          enabled: true,
          intervalMs: input.intervalMs ?? BROWSER_FRAME_RECORDING_INTERVAL_MS,
        }),
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      },
    );
    if (!response.ok) return false;
    const payload = (await response.json().catch(() => null)) as
      | BrowserRecordingManifest
      | null;
    return payload?.recording === true;
  } catch {
    return false;
  }
}

/** Read a session's recording manifest. Never throws. */
export async function fetchBrowserRecordingManifest(input: {
  workerUrl: string;
  sessionId: string;
  sessionToken: string;
}): Promise<BrowserRecordingManifest | null> {
  try {
    const response = await fetch(
      `${workerBase(input.workerUrl)}/sessions/${encodeURIComponent(input.sessionId)}/recording`,
      {
        headers: { authorization: `Bearer ${input.sessionToken}` },
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as
      | {
          recording?: boolean;
          available?: boolean;
          framesRecorded?: number;
          frames?: Array<{ id?: string; createdAt?: string; size?: number }>;
        }
      | null;
    if (!payload) return null;
    return {
      recording: payload.recording === true,
      available: payload.available,
      framesRecorded: payload.framesRecorded,
      frames: (payload.frames ?? [])
        .filter((frame) => typeof frame.id === 'string' && typeof frame.createdAt === 'string')
        .map((frame) => ({
          id: frame.id as string,
          capturedAt: frame.createdAt as string,
          size: typeof frame.size === 'number' ? frame.size : 0,
        })),
    };
  } catch {
    return null;
  }
}

async function fetchRecordedFrame(input: {
  workerUrl: string;
  sessionId: string;
  sessionToken: string;
  frameId: string;
}): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(
      `${workerBase(input.workerUrl)}/sessions/${encodeURIComponent(input.sessionId)}/recording?frame=${encodeURIComponent(input.frameId)}`,
      {
        headers: { authorization: `Bearer ${input.sessionToken}` },
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
      },
    );
    if (!response.ok) return null;
    return await response.arrayBuffer();
  } catch {
    return null;
  }
}

export type BrowserFrameSyncResult = {
  /** The worker answered with a manifest (recording reachable). */
  available: boolean;
  /** Frames newly persisted into the run's library by this sync. */
  recorded: number;
  /** Sampled frames already present from an earlier sync. */
  alreadyRecorded: number;
  /** Frames the worker reported for this session. */
  reported: number;
};

/**
 * Copy a browser session's recorded frames into the studio run's own
 * library (storage bytes + studio_run_artifacts rows), deduped by
 * frame id so repeated syncs only move new frames. Never throws.
 */
export async function syncBrowserFramesToRun(
  db: SupabaseClient,
  input: {
    workerUrl: string;
    sessionId: string;
    sessionToken: string;
    runId: string;
    userId: string;
    maxFrames?: number;
  },
): Promise<BrowserFrameSyncResult> {
  const empty: BrowserFrameSyncResult = {
    available: false,
    recorded: 0,
    alreadyRecorded: 0,
    reported: 0,
  };
  try {
    const manifest = await fetchBrowserRecordingManifest(input);
    if (!manifest) return empty;
    const sampled = sampleFrameEntries(manifest.frames, input.maxFrames);
    const result: BrowserFrameSyncResult = {
      available: true,
      recorded: 0,
      alreadyRecorded: 0,
      reported: manifest.frames.length,
    };
    if (!sampled.length) return result;

    const { data: existing } = await db
      .from('studio_run_artifacts')
      .select('metadata')
      .eq('run_id', input.runId)
      .eq('artifact_type', BROWSER_FRAME_ARTIFACT_TYPE)
      .limit(2000);
    const known = new Set<string>();
    for (const row of (existing ?? []) as Array<{ metadata: unknown }>) {
      const frameId = (row.metadata as { frame_id?: unknown } | null)?.frame_id;
      if (typeof frameId === 'string') known.add(frameId);
    }

    const sequenceBase = known.size;
    for (const frame of sampled) {
      if (known.has(frame.id)) {
        result.alreadyRecorded += 1;
        continue;
      }
      const bytes = await fetchRecordedFrame({ ...input, frameId: frame.id });
      if (!bytes) continue;
      const uri = frameStoragePath(input.userId, input.runId, frame.id);
      const upload = await db.storage
        .from(BROWSER_FRAMES_BUCKET)
        .upload(uri, bytes, { contentType: 'image/jpeg', upsert: true });
      if (upload.error) continue;
      const { error } = await db.from('studio_run_artifacts').insert({
        run_id: input.runId,
        artifact_type: BROWSER_FRAME_ARTIFACT_TYPE,
        name: `Browser frame ${sequenceBase + result.recorded + 1}`,
        uri,
        status: 'generated',
        metadata: {
          frame_id: frame.id,
          session_id: input.sessionId,
          captured_at: frame.capturedAt,
          sequence: sequenceBase + result.recorded,
          content_type: 'image/jpeg',
          size: frame.size,
        },
      });
      if (error) continue;
      known.add(frame.id);
      result.recorded += 1;
    }

    if (result.recorded > 0) {
      await appendStudioRunEvent(
        db,
        input.runId,
        'browser.frames.recorded',
        `${result.recorded} browser frame${result.recorded === 1 ? '' : 's'} recorded to this run's library (${known.size} total).`,
        {
          recorded: result.recorded,
          total: known.size,
          reported: result.reported,
          session_id: input.sessionId,
        },
      ).catch(() => null);
    }
    return result;
  } catch {
    return empty;
  }
}
