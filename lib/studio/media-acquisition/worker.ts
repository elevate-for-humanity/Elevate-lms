import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { recommendLicensedMediaForCourse } from '@/lib/media/licensed-course-media';
import { reconcileStudioRunFromTask } from '@/lib/devstudio/studio-run-reconciler';
import { UltimatePlatformMedia } from '@/lib/ultimate-course-builder/adapters/platform-media';
import { resumeMediaDependency } from '@/lib/ultimate-course-builder/worker/resume-media-dependency';
import { sceneMediaIntake } from '@/lib/ultimate-course-builder/worker/scene-media-intake';
import {
  EnvatoSessionAcquirer,
  EnvatoSessionError,
  StudioBrowserClient,
  touchEnvatoHeldSession,
  verifyEnvatoHeldSession,
  type EnvatoSessionTouch,
  type EnvatoSessionVerdict,
} from './envato-session-client';
import { writeStoredLicensedEntitlement } from './entitlement-writer';
import { deriveSceneQueries, matchSceneCandidates } from './matcher';
import { PexelsClient, PexelsError } from './pexels-client';
import type {
  AcquiredAsset,
  MediaAcquisitionRunSummary,
  SceneMediaIntake,
  SceneOutcome,
} from './types';

/**
 * The server-side media acquirer: the dispatcher the scene-gap flow never
 * had. Media-acquisition studio_runs used to sit in `planning` forever
 * because the only consumer was a human-driven browser session. This worker
 * claims them, works each scene through the channels that genuinely exist
 * server-side, and leaves every unfilled scene with its reason on the
 * record:
 *
 * 1. Pexels API — programmatic acquisition under the Pexels License, with
 *    the provider's own per-item record as the license evidence.
 * 2. Envato held session — the login the platform already holds (the Studio
 *    browser service's encrypted provider-session store), driven
 *    server-side through the workspace flow's own mechanics, with
 *    item-page-observed license evidence.
 * 3. Browser channel — scenes neither channel can genuinely match stay
 *    blocked with `browser_channel_required` and the reason named, for the
 *    interactive workspace pass. A scene is never marked satisfied by an
 *    unmatched or unlicensed asset.
 *
 * Every scene's work is an ai_tasks row linked to its studio_run_step, and
 * terminal task states are projected onto the run graph by the existing
 * studio-run reconciler — the same contract every other Studio lane uses.
 */

type Db = SupabaseClient<any, any, any>;

export const MEDIA_ACQUISITION_TOOL = 'studio.media.acquire';
const STALE_EXECUTING_MS = 30 * 60 * 1000;

export type MediaAcquisitionDeps = {
  pexels: Pick<PexelsClient, 'configured' | 'searchVideos' | 'searchPhotos' | 'download' | 'licenseRecordFor'>;
  browserClient: StudioBrowserClient;
  envato: Pick<EnvatoSessionAcquirer, 'acquireScene'>;
  verifyEnvato: (ownerId: string) => Promise<EnvatoSessionVerdict>;
  touchEnvato: (ownerId: string) => Promise<EnvatoSessionTouch>;
  writeEntitlement: typeof writeStoredLicensedEntitlement;
  reconcile: typeof reconcileStudioRunFromTask;
  recommend: typeof recommendLicensedMediaForCourse;
  acquire: (courseId: string) => Promise<{ attached: number; pending: number }>;
  resume: typeof resumeMediaDependency;
  now: () => Date;
};

export function defaultMediaAcquisitionDeps(db: Db): MediaAcquisitionDeps {
  const browserClient = new StudioBrowserClient();
  return {
    pexels: new PexelsClient(),
    browserClient,
    envato: new EnvatoSessionAcquirer(browserClient),
    verifyEnvato: (ownerId) => verifyEnvatoHeldSession(browserClient, ownerId),
    touchEnvato: (ownerId) => touchEnvatoHeldSession(browserClient, ownerId),
    writeEntitlement: writeStoredLicensedEntitlement,
    reconcile: reconcileStudioRunFromTask,
    recommend: recommendLicensedMediaForCourse,
    acquire: async (courseId) => new UltimatePlatformMedia(db).acquire({ courseId }),
    resume: resumeMediaDependency,
    now: () => new Date(),
  };
}

type RunRow = {
  id: string;
  user_id: string;
  course_id: string | null;
  status: string;
  context: Record<string, unknown> | null;
  updated_at: string;
};

function isMediaRun(run: RunRow): SceneMediaIntake[] {
  return sceneMediaIntake(run.context ?? {});
}

function allScenesBrowserDisposed(run: RunRow, scenes: SceneMediaIntake[]): boolean {
  const disposition = (run.context?.server_acquisition ?? null) as
    | { scenes?: Record<string, { status?: string }> }
    | null;
  if (!disposition?.scenes) return false;
  return scenes.every(
    (scene) => disposition.scenes?.[scene.key]?.status === 'browser_channel_required',
  );
}

/**
 * Claim planning media runs (and stale executing ones whose worker died)
 * with a compare-and-swap on status, so two drains can never claim the
 * same run. Returns the claimed runs with their parsed scenes.
 */
export async function claimMediaAcquisitionRuns(
  db: Db,
  options: { limit?: number; now?: Date } = {},
): Promise<Array<{ run: RunRow; scenes: SceneMediaIntake[] }>> {
  const limit = options.limit ?? 3;
  const now = options.now ?? new Date();
  const staleBefore = new Date(now.getTime() - STALE_EXECUTING_MS).toISOString();
  const { data, error } = await db
    .from('studio_runs')
    .select('id,user_id,course_id,status,context,updated_at')
    .like('idempotency_key', 'ultimate-media:%')
    .or(`status.eq.planning,and(status.eq.executing,updated_at.lt.${staleBefore})`)
    .order('created_at', { ascending: true })
    .limit(limit * 3);
  if (error) throw error;
  const claimed: Array<{ run: RunRow; scenes: SceneMediaIntake[] }> = [];
  for (const row of (data ?? []) as RunRow[]) {
    if (claimed.length >= limit) break;
    const scenes = isMediaRun(row);
    if (!scenes.length) continue;
    if (row.status === 'planning' && allScenesBrowserDisposed(row, scenes)) continue;
    const { data: updated, error: claimError } = await db
      .from('studio_runs')
      .update({ status: 'executing', started_at: now.toISOString(), updated_at: now.toISOString() })
      .eq('id', row.id)
      .eq('status', row.status)
      .select('id,user_id,course_id,status,context,updated_at')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!updated) continue; // another drain won the race
    claimed.push({ run: updated as RunRow, scenes });
    await db.from('studio_run_events').insert({
      run_id: row.id,
      event_type: 'media_acquisition.claimed',
      level: 'info',
      message: `Server-side media acquisition claimed ${scenes.length} scene gap(s).`,
      payload: { scenes: scenes.map((scene) => scene.key), claimedFrom: row.status },
    });
  }
  return claimed;
}

async function ensureSteps(
  db: Db,
  run: RunRow,
  scenes: SceneMediaIntake[],
): Promise<Map<string, string>> {
  const { data: existing, error } = await db
    .from('studio_run_steps')
    .select('id,ordinal')
    .eq('run_id', run.id)
    .order('ordinal', { ascending: true });
  if (error) throw error;
  const byOrdinal = new Map<number, string>(
    (existing ?? []).map((step: any) => [Number(step.ordinal), String(step.id)]),
  );
  const stepIds = new Map<string, string>();
  for (const [index, scene] of scenes.entries()) {
    const existingId = byOrdinal.get(index);
    if (existingId) {
      stepIds.set(scene.key, existingId);
      continue;
    }
    const { data: inserted, error: insertError } = await db
      .from('studio_run_steps')
      .insert({
        run_id: run.id,
        ordinal: index,
        name: `Acquire licensed media: ${scene.label} (${scene.sceneId})`,
        tool_name: MEDIA_ACQUISITION_TOOL,
        status: 'pending',
        required: true,
        input: {
          sceneKey: scene.key,
          sceneId: scene.sceneId,
          lessonId: scene.lessonId,
          stage: scene.stage,
          visualRequirement: scene.visualRequirement,
          gapReason: scene.reason,
        },
      })
      .select('id')
      .single();
    if (insertError) throw insertError;
    stepIds.set(scene.key, String((inserted as { id: string }).id));
  }
  return stepIds;
}

export async function seedUsedItemIds(db: Db, courseId: string): Promise<Set<string>> {
  const { data, error } = await db
    .from('licensed_media_entitlements')
    .select('provider,provider_item_id,metadata')
    .limit(500);
  if (error) throw error;
  const used = new Set<string>();
  for (const row of data ?? []) {
    const metadata = (row as any).metadata ?? {};
    const scoped =
      metadata.courseId === courseId ||
      (Array.isArray(metadata.referenceCourseIds) && metadata.referenceCourseIds.includes(courseId));
    if (scoped) used.add(`${(row as any).provider}:${(row as any).provider_item_id}`);
  }
  return used;
}

/* ------------------------------------------------------------------ */
/* Envato held-session health: the ledger + the scheduled self-heal.   */
/*                                                                     */
/* Every verdict the platform reaches about the held Envato login —    */
/* from a run's per-run verification or from the drain's keep-alive    */
/* touch — is written to platform_health_checks (check_type            */
/* 'envato_session'), the platform's health ledger. A dead session is  */
/* a ledger entry with a named exception, never a page to the owner    */
/* and never a silent stall: the drain keeps reporting it, the         */
/* builder surface shows it, and scenes keep flowing through the       */
/* Pexels channel meanwhile.                                           */
/* ------------------------------------------------------------------ */

export const ENVATO_SESSION_CHECK_TYPE = 'envato_session';

/** The named exception for a session state, or null when the held login
 * is healthy. These names are the contract other surfaces match on. */
export function envatoSessionExceptionName(state: EnvatoSessionVerdict['state']): string | null {
  switch (state) {
    case 'authenticated':
      return null;
    case 'not_authenticated':
    case 'no_session':
      return 'ENVATO_SESSION_NOT_AUTHENTICATED';
    case 'not_configured':
      return 'ENVATO_BROWSER_SERVICE_NOT_CONFIGURED';
    case 'service_error':
      return 'ENVATO_SERVICE_ERROR';
  }
}

export type EnvatoSessionHealthSource = 'keep-alive' | 'run-verify' | 'builder-surface';

/** Append one verdict to the health ledger. Returns false instead of
 * throwing when the ledger write itself fails — a bookkeeping failure
 * must never take the drain down with it; callers surface the boolean. */
export async function recordEnvatoSessionHealth(
  db: Db,
  input: {
    ownerId: string;
    verdict: EnvatoSessionVerdict;
    source: EnvatoSessionHealthSource;
    touched?: boolean;
    now?: Date;
  },
): Promise<boolean> {
  const exception = envatoSessionExceptionName(input.verdict.state);
  const status =
    input.verdict.state === 'authenticated'
      ? 'pass'
      : input.verdict.state === 'not_configured'
        ? 'warning'
        : 'fail';
  try {
    const { error } = await db.from('platform_health_checks').insert({
      check_type: ENVATO_SESSION_CHECK_TYPE,
      status,
      error_message: exception
        ? `${exception} (${input.verdict.state})`
        : null,
      details: {
        ownerId: input.ownerId,
        source: input.source,
        state: input.verdict.state,
        exception,
        touched: input.touched ?? null,
        ...input.verdict.evidence,
      },
      checked_at: (input.now ?? new Date()).toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

type LatestSessionHealth = {
  state: string;
  checkedAt: Date;
};

/** The most recent ledger verdict for one owner, if any. The ledger is
 * small (one row per verdict), so a short recent window filtered in
 * memory is exact and avoids JSONB filter gymnastics. */
async function latestEnvatoSessionHealth(
  db: Db,
  ownerId: string,
): Promise<LatestSessionHealth | null> {
  const { data, error } = await db
    .from('platform_health_checks')
    .select('details,checked_at')
    .eq('check_type', ENVATO_SESSION_CHECK_TYPE)
    .order('checked_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  for (const row of (data ?? []) as Array<{ details?: Record<string, unknown>; checked_at?: string }>) {
    if (row.details?.ownerId !== ownerId) continue;
    const checkedAt = row.checked_at ? new Date(row.checked_at) : null;
    if (!checkedAt || Number.isNaN(checkedAt.getTime())) continue;
    return { state: String(row.details?.state ?? ''), checkedAt };
  }
  return null;
}

/** How long a verdict of each kind stays fresh before the drain touches
 * the session again. A healthy session is re-touched on a slow cadence
 * purely to roll its cookies; a dead one is re-probed hourly (a touch
 * cannot revive it — the re-probe exists so recovery is detected the
 * moment the store is re-seeded, and so the ledger keeps naming the
 * exception); a service error retries sooner. */
export function envatoSessionFreshWindowMs(state: string): number {
  switch (state) {
    case 'authenticated':
      return 6 * 60 * 60 * 1000;
    case 'service_error':
      return 15 * 60 * 1000;
    default:
      return 60 * 60 * 1000;
  }
}

export type EnvatoSessionMaintenance = {
  ownerId: string;
  action: 'touched' | 'skipped_fresh';
  state: EnvatoSessionVerdict['state'] | string;
  touched: boolean;
  ledgerWritten: boolean;
};

/**
 * One owner's scheduled session maintenance: touch the held session
 * (open → verify → walk the authenticated pages → close, which is what
 * checkpoints the refreshed cookies into the store) unless the ledger
 * already holds a fresh verdict for that owner, and write the outcome
 * to the ledger either way it resolves. Never throws on a verdict —
 * a dead session is a result, not an exception in the machinery.
 */
export async function maintainEnvatoHeldSession(
  db: Db,
  deps: MediaAcquisitionDeps,
  ownerId: string,
  options: { now?: Date } = {},
): Promise<EnvatoSessionMaintenance> {
  const now = options.now ?? deps.now();
  const latest = await latestEnvatoSessionHealth(db, ownerId).catch(() => null);
  if (latest && now.getTime() - latest.checkedAt.getTime() < envatoSessionFreshWindowMs(latest.state)) {
    return {
      ownerId,
      action: 'skipped_fresh',
      state: latest.state,
      touched: false,
      ledgerWritten: false,
    };
  }
  const touch = await deps.touchEnvato(ownerId);
  const ledgerWritten = await recordEnvatoSessionHealth(db, {
    ownerId,
    verdict: touch,
    source: 'keep-alive',
    touched: touch.touched,
    now,
  });
  return { ownerId, action: 'touched', state: touch.state, touched: touch.touched, ledgerWritten };
}

/** Distinct owners of still-planning media runs — the sessions the
 * keep-alive exists to protect. */
async function mediaRunOwners(db: Db, limit = 3): Promise<string[]> {
  const { data, error } = await db
    .from('studio_runs')
    .select('user_id')
    .like('idempotency_key', 'ultimate-media:%')
    .eq('status', 'planning')
    .limit(100);
  if (error) throw error;
  const owners: string[] = [];
  for (const row of (data ?? []) as Array<{ user_id?: string }>) {
    const owner = String(row.user_id ?? '');
    if (owner && !owners.includes(owner)) owners.push(owner);
    if (owners.length >= limit) break;
  }
  return owners;
}

async function startSceneTask(
  db: Db,
  run: RunRow,
  stepId: string,
  scene: SceneMediaIntake,
): Promise<string> {
  const { data: existing, error: lookupError } = await db
    .from('ai_tasks')
    .select('id,status')
    .eq('studio_run_id', run.id)
    .eq('studio_run_step_id', stepId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (existing && ['running', 'completed'].includes(String((existing as any).status))) {
    return String((existing as any).id);
  }
  const now = new Date().toISOString();
  const { data: task, error } = await db
    .from('ai_tasks')
    .insert({
      title: `Acquire licensed media for scene ${scene.sceneId}`,
      description: scene.visualRequirement,
      command: `Acquire a distinct licensed asset for scene ${scene.sceneId}: ${scene.visualRequirement}`,
      status: 'running',
      priority: 'medium',
      requested_by: run.user_id,
      created_by: run.user_id,
      user_id: run.user_id,
      studio_run_id: run.id,
      studio_run_step_id: stepId,
      tool_name: MEDIA_ACQUISITION_TOOL,
      tool_input: { sceneKey: scene.key, sceneId: scene.sceneId, stage: scene.stage },
      attempts: 1,
      execution_token: randomUUID(),
      started_at: now,
    })
    .select('id')
    .single();
  if (error || !task) throw error ?? new Error('MEDIA_TASK_CREATE_FAILED');
  return String((task as { id: string }).id);
}

async function finishSceneTask(
  db: Db,
  deps: MediaAcquisitionDeps,
  taskId: string,
  outcome:
    | { kind: 'completed'; payload: Record<string, unknown> }
    | { kind: 'blocked'; reason: string },
): Promise<void> {
  const now = new Date().toISOString();
  const update =
    outcome.kind === 'completed'
      ? {
          status: 'completed',
          result_json: { status: 'completed', executed: true, payload: outcome.payload },
          tool_output: outcome.payload,
          error_message: null,
          completed_at: now,
          updated_at: now,
        }
      : {
          status: 'blocked',
          result_json: { status: 'blocked', executed: false, payload: { reason: outcome.reason } },
          tool_output: { reason: outcome.reason },
          error_message: outcome.reason,
          completed_at: now,
          updated_at: now,
        };
  const { data, error } = await db.from('ai_tasks').update(update).eq('id', taskId).select('*').single();
  if (error || !data) throw error ?? new Error('MEDIA_TASK_FINISH_FAILED');
  await deps.reconcile(db, data as any);
}

async function acquireViaPexels(
  deps: MediaAcquisitionDeps,
  scene: SceneMediaIntake,
  usedItemIds: ReadonlySet<string>,
): Promise<AcquiredAsset | null> {
  if (!(await deps.pexels.configured())) return null;
  const queries = deriveSceneQueries(scene.visualRequirement);
  for (const query of queries) {
    const videos = await deps.pexels.searchVideos(query);
    let match = matchSceneCandidates({
      visualRequirement: scene.visualRequirement,
      stage: scene.stage,
      candidates: videos,
      usedItemIds,
    });
    if (!match) {
      const photos = await deps.pexels.searchPhotos(query);
      match = matchSceneCandidates({
        visualRequirement: scene.visualRequirement,
        stage: scene.stage,
        candidates: photos,
        usedItemIds,
      });
    }
    if (!match) continue;
    const { bytes, mimeType } = await deps.pexels.download(match.candidate);
    return {
      candidate: match.candidate,
      bytes,
      mimeType,
      license: deps.pexels.licenseRecordFor(match.candidate) as unknown as Record<string, unknown>,
    };
  }
  return null;
}

export async function processMediaAcquisitionRun(
  db: Db,
  run: RunRow,
  scenes: SceneMediaIntake[],
  deps: MediaAcquisitionDeps = defaultMediaAcquisitionDeps(db),
): Promise<MediaAcquisitionRunSummary> {
  const courseId = scenes[0]?.courseId ?? run.course_id ?? '';
  const stepIds = await ensureSteps(db, run, scenes);
  const usedItemIds = await seedUsedItemIds(db, courseId);
  const context = (run.context ?? {}) as Record<string, unknown>;
  const workspaceTarget =
    typeof context.browser_target === 'string' ? context.browser_target : undefined;

  // The Envato held login is verified once per run, lazily — only when a
  // scene actually needs the channel — and the verdict is reused.
  let envatoVerdict: EnvatoSessionVerdict | null = null;
  const outcomes: SceneOutcome[] = [];

  for (const scene of scenes) {
    const stepId = stepIds.get(scene.key);
    if (!stepId) continue;
    const taskId = await startSceneTask(db, run, stepId, scene);
    let acquired: AcquiredAsset | null = null;
    let channel: string | undefined;
    let providerFailure: string | undefined;

    try {
      acquired = await acquireViaPexels(deps, scene, usedItemIds);
      if (acquired) channel = 'pexels-api';
    } catch (error) {
      providerFailure = `provider_error: pexels ${error instanceof PexelsError ? error.message : String(error)}`;
    }

    if (!acquired) {
      if (!envatoVerdict) envatoVerdict = await deps.verifyEnvato(run.user_id);
      if (envatoVerdict.state === 'authenticated') {
        try {
          acquired = await deps.envato.acquireScene({
            ownerId: run.user_id,
            workspaceTarget,
            scene,
            queries: deriveSceneQueries(scene.visualRequirement),
            usedItemIds,
          });
          if (acquired) channel = 'envato-session';
        } catch (error) {
          if (error instanceof EnvatoSessionError && error.code === 'ENVATO_NAV_NO_MATCH') {
            // A genuine no-match in the subscription library: fall through
            // to the browser-channel disposition below.
          } else {
            providerFailure = `provider_error: envato-session ${error instanceof Error ? error.message : String(error)}`;
          }
        }
      } else if (envatoVerdict.state === 'not_authenticated' || envatoVerdict.state === 'no_session') {
        providerFailure = `provider_error: envato-session ENVATO_SESSION_NOT_AUTHENTICATED (${envatoVerdict.state})`;
      } else if (envatoVerdict.state === 'service_error') {
        providerFailure = `provider_error: envato-session ENVATO_SERVICE_ERROR`;
      }
    }

    if (acquired && channel) {
      try {
        const written = await deps.writeEntitlement(db, {
          courseId,
          scene: { key: scene.key, sceneId: scene.sceneId, visualRequirement: scene.visualRequirement },
          acquired,
          userId: run.user_id,
        });
        usedItemIds.add(`${acquired.candidate.provider}:${acquired.candidate.providerItemId}`);
        const payload = {
          sceneKey: scene.key,
          sceneId: scene.sceneId,
          channel,
          provider: acquired.candidate.provider,
          providerItemId: acquired.candidate.providerItemId,
          entitlementId: written.entitlementId,
          storagePath: written.storagePath,
        };
        await finishSceneTask(db, deps, taskId, { kind: 'completed', payload });
        outcomes.push({
          sceneKey: scene.key,
          sceneId: scene.sceneId,
          status: 'acquired',
          channel,
          entitlementId: written.entitlementId,
          providerItemId: acquired.candidate.providerItemId,
        });
        continue;
      } catch (error) {
        providerFailure = `provider_error: entitlement_write ${error instanceof Error ? error.message : String(error)}`;
      }
    }

    const reason = providerFailure
      ? `browser_channel_required: no server channel could acquire this scene (${providerFailure}); the Envato workspace route remains for the interactive pass`
      : 'browser_channel_required: no licensed match in the Pexels library or the Envato subscription library for this scene; the Envato workspace route remains for the interactive pass';
    await finishSceneTask(db, deps, taskId, { kind: 'blocked', reason });
    outcomes.push({
      sceneKey: scene.key,
      sceneId: scene.sceneId,
      status: 'browser_channel_required',
      reason,
      retryable: Boolean(providerFailure),
    });
  }

  // The run's Envato verdict joins the health ledger, so session health
  // is a queryable record across passes — not just a line in this run's
  // context. A dead session reads there as its named exception.
  if (envatoVerdict) {
    await recordEnvatoSessionHealth(db, {
      ownerId: run.user_id,
      verdict: envatoVerdict,
      source: 'run-verify',
      now: deps.now(),
    });
  }

  // Attach what was acquired through the existing machinery, then resume
  // the builder exactly as a workspace acquisition would.
  let attached = 0;
  const acquiredCount = outcomes.filter((outcome) => outcome.status === 'acquired').length;
  if (acquiredCount > 0) {
    await deps.recommend({ db, courseId });
    const result = await deps.acquire(courseId);
    attached = result.attached;
    const lessonIds = [...new Set(scenes.map((scene) => scene.lessonId).filter(Boolean))] as string[];
    if (attached > 0 && lessonIds.length) await deps.resume(db, courseId, lessonIds);
  }

  const summary: MediaAcquisitionRunSummary = {
    runId: run.id,
    courseId,
    scenesTotal: scenes.length,
    acquired: acquiredCount,
    browserChannelRequired: outcomes.filter((o) => o.status === 'browser_channel_required').length,
    channelErrors: outcomes.filter((o) => o.retryable).length,
    attached,
    outcomes,
  };

  const sceneDispositions: Record<string, unknown> = {};
  for (const outcome of outcomes) {
    sceneDispositions[outcome.sceneKey] = {
      status: outcome.status,
      channel: outcome.channel ?? null,
      entitlementId: outcome.entitlementId ?? null,
      reason: outcome.reason ?? null,
      at: deps.now().toISOString(),
    };
  }
  const { data: fresh } = await db
    .from('studio_runs')
    .select('status,context')
    .eq('id', run.id)
    .maybeSingle();
  const freshContext = ((fresh as any)?.context ?? {}) as Record<string, unknown>;
  const runUpdate: Record<string, unknown> = {
    context: {
      ...freshContext,
      server_acquisition: {
        scenes: sceneDispositions,
        envatoSession: envatoVerdict ? { state: envatoVerdict.state, ...envatoVerdict.evidence } : null,
        updatedAt: deps.now().toISOString(),
      },
    },
    result: {
      ...(((fresh as any)?.result ?? {}) as Record<string, unknown>),
      media_acquisition: summary,
    },
    updated_at: deps.now().toISOString(),
  };
  // The reconciler may already have completed the run (every step verified).
  // Only a still-executing run with unfilled scenes is parked blocked, with
  // the per-scene reasons above — never overwritten, never silent.
  if ((fresh as any)?.status === 'executing' && summary.browserChannelRequired > 0) {
    runUpdate.status = 'blocked';
    runUpdate.failure = {
      message: `${summary.browserChannelRequired} scene(s) require the browser channel (Envato workspace); see context.server_acquisition.scenes for per-scene reasons`,
    };
  }
  await db.from('studio_runs').update(runUpdate).eq('id', run.id);
  await db.from('studio_run_events').insert({
    run_id: run.id,
    event_type: 'media_acquisition.completed',
    level: summary.browserChannelRequired > 0 ? 'warning' : 'info',
    message: `Server-side media acquisition finished: ${summary.acquired} acquired, ${summary.attached} attached, ${summary.browserChannelRequired} browser-channel-required.`,
    payload: { ...summary, outcomes: undefined },
  });
  return summary;
}

/** One drain pass: maintain the held Envato sessions (the scheduled
 * keep-alive touch + health-ledger write), then claim newly-planning
 * media runs and process them. Wired into the 5-minute ai-lanes drain
 * so the queue self-feeds and the login the builders depend on is
 * renewed long before it can expire unnoticed. */
export async function drainStudioMediaAcquisition(
  db: Db,
  options: { limit?: number; deps?: MediaAcquisitionDeps } = {},
): Promise<{
  claimed: number;
  summaries: MediaAcquisitionRunSummary[];
  sessionMaintenance: EnvatoSessionMaintenance[];
}> {
  const deps = options.deps ?? defaultMediaAcquisitionDeps(db);
  const sessionMaintenance: EnvatoSessionMaintenance[] = [];
  try {
    for (const ownerId of await mediaRunOwners(db)) {
      try {
        sessionMaintenance.push(await maintainEnvatoHeldSession(db, deps, ownerId));
      } catch {
        // One owner's maintenance must never starve the others or the
        // drain itself; the next pass retries, and run-verify verdicts
        // still land in the ledger from any run that processes.
      }
    }
  } catch {
    // Owner discovery failing is not a drain failure; claiming proceeds.
  }
  const claimed = await claimMediaAcquisitionRuns(db, { limit: options.limit ?? 3 });
  const summaries: MediaAcquisitionRunSummary[] = [];
  for (const entry of claimed) {
    summaries.push(await processMediaAcquisitionRun(db, entry.run, entry.scenes, deps));
  }
  return { claimed: claimed.length, summaries, sessionMaintenance };
}
