import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  EnvatoSessionAcquirer,
  EnvatoSessionError,
  StudioBrowserClient,
  verifyEnvatoHeldSession,
  type EnvatoSessionVerdict,
} from './envato-session-client';
import { writeStoredLicensedEntitlement } from './entitlement-writer';
import { deriveSceneQueries, matchSceneCandidates } from './matcher';
import { PexelsClient } from './pexels-client';
import type { AcquiredAsset, MediaCandidate, SceneMediaIntake } from './types';
import { recordEnvatoSessionHealth, seedUsedItemIds } from './worker';

/**
 * The builder surface: the server-side search / acquire / attach path the
 * Media Studio panels call, so a course builder never has to open
 * envato.com or drive a browser session to get a licensed image or clip.
 *
 * Channels, in the order this surface tries them:
 * 1. Envato subscription, through the held session the platform already
 *    owns (the Studio browser service's encrypted provider-session
 *    store), with the item page's own license banner as the evidence.
 *    This is the subscription Elizabeth paid for; it is the primary
 *    channel here.
 * 2. Pexels API, under the Pexels License, with the provider's own
 *    per-item record as the evidence. This is the automatic fallback:
 *    when the Envato session is down (expired, unseeded, service error),
 *    acquisition degrades to Pexels instead of blocking the builder.
 *
 * The fallback is never silent: every response carries the per-channel
 * attempts and a `fallbackUsed` flag, and when the acquire belongs to a
 * studio run the same record lands on that run's event log. The
 * entitlement itself is written by the same fail-closed writer the drain
 * uses — no valid license evidence, no entitlement, on either channel.
 */

type Db = SupabaseClient<any, any, any>;

export type BuilderSurfaceDeps = {
  pexels: Pick<PexelsClient, 'configured' | 'searchVideos' | 'searchPhotos' | 'download' | 'licenseRecordFor'>;
  envato: Pick<EnvatoSessionAcquirer, 'acquireScene'>;
  verifyEnvato: (ownerId: string) => Promise<EnvatoSessionVerdict>;
  writeEntitlement: typeof writeStoredLicensedEntitlement;
  now: () => Date;
};

export function defaultBuilderSurfaceDeps(): BuilderSurfaceDeps {
  const browserClient = new StudioBrowserClient();
  return {
    pexels: new PexelsClient(),
    envato: new EnvatoSessionAcquirer(browserClient),
    verifyEnvato: (ownerId) => verifyEnvatoHeldSession(browserClient, ownerId),
    writeEntitlement: writeStoredLicensedEntitlement,
    now: () => new Date(),
  };
}

export type BuilderChannelAttempt = {
  channel: 'envato-session' | 'pexels-api';
  outcome: string;
};

export type BuilderSearchResult = {
  query: string;
  candidates: MediaCandidate[];
  channels: {
    pexelsApi: { configured: boolean; resultCount: number; error?: string };
    envatoSession: { state: EnvatoSessionVerdict['state']; evidence: Record<string, unknown> };
  };
};

/**
 * Search what a builder can acquire right now. Pexels answers with real
 * candidates from its API. Envato's subscription library has no search
 * API — its candidates are produced per-scene at acquire time by the
 * session acquirer — so search reports the held session's verified state
 * instead of pretending to list items it has not observed.
 */
export async function searchBuilderMedia(
  deps: BuilderSurfaceDeps,
  input: { query: string; ownerId: string; limit?: number },
): Promise<BuilderSearchResult> {
  const query = input.query.trim();
  const limit = input.limit ?? 24;
  let pexelsConfigured = false;
  let pexelsError: string | undefined;
  const candidates: MediaCandidate[] = [];
  try {
    pexelsConfigured = await deps.pexels.configured();
    if (pexelsConfigured && query) {
      const seen = new Set<string>();
      for (const batch of [
        await deps.pexels.searchVideos(query),
        await deps.pexels.searchPhotos(query),
      ]) {
        for (const candidate of batch) {
          if (seen.has(candidate.providerItemId)) continue;
          seen.add(candidate.providerItemId);
          candidates.push(candidate);
        }
      }
    }
  } catch (error) {
    pexelsError = error instanceof Error ? error.message : String(error);
  }
  const envatoVerdict = await deps.verifyEnvato(input.ownerId);
  return {
    query,
    candidates: candidates.slice(0, limit),
    channels: {
      pexelsApi: {
        configured: pexelsConfigured,
        resultCount: candidates.length,
        ...(pexelsError ? { error: pexelsError } : {}),
      },
      envatoSession: { state: envatoVerdict.state, evidence: envatoVerdict.evidence },
    },
  };
}

export class BuilderAcquireError extends Error {
  readonly code = 'BUILDER_ACQUIRE_NO_CHANNEL';
  readonly attempts: BuilderChannelAttempt[];
  constructor(attempts: BuilderChannelAttempt[]) {
    super('BUILDER_ACQUIRE_NO_CHANNEL');
    this.name = 'BuilderAcquireError';
    this.attempts = attempts;
  }
}

export type BuilderAcquireResult = {
  entitlementId: string;
  storagePath: string;
  channel: 'envato-session' | 'pexels-api';
  provider: string;
  providerItemId: string;
  /** True when the channel that served the asset is not the primary
   * channel for this surface (or not the channel the builder asked
   * for) — the fallback engaged, and it is reported, never silent. */
  fallbackUsed: boolean;
  attempts: BuilderChannelAttempt[];
  runRecorded: boolean;
};

function sceneIntakeFor(input: {
  courseId: string;
  sceneId: string;
  visualRequirement: string;
  stage?: string;
}): SceneMediaIntake {
  return {
    key: `${encodeURIComponent(input.courseId)}/builder/${encodeURIComponent(input.sceneId)}`,
    courseId: input.courseId,
    competencyId: '',
    lessonId: null,
    sceneId: input.sceneId,
    label: input.sceneId,
    stage: input.stage ?? '',
    visualRequirement: input.visualRequirement,
    reason: 'builder_acquire',
  };
}

async function acquireViaPexelsForBuilder(
  deps: BuilderSurfaceDeps,
  input: {
    visualRequirement: string;
    stage?: string;
    providerItemId?: string;
    usedItemIds: ReadonlySet<string>;
  },
): Promise<AcquiredAsset | { failure: string }> {
  if (!(await deps.pexels.configured())) return { failure: 'PEXELS_NOT_CONFIGURED' };
  const queries = deriveSceneQueries(input.visualRequirement);
  const pool: MediaCandidate[] = [];
  const seen = new Set<string>();
  for (const query of queries) {
    for (const batch of [await deps.pexels.searchVideos(query), await deps.pexels.searchPhotos(query)]) {
      for (const candidate of batch) {
        if (seen.has(candidate.providerItemId)) continue;
        seen.add(candidate.providerItemId);
        pool.push(candidate);
      }
    }
    if (input.providerItemId && pool.some((c) => c.providerItemId === input.providerItemId)) break;
  }
  let candidate: MediaCandidate | undefined;
  if (input.providerItemId) {
    candidate = pool.find((entry) => entry.providerItemId === input.providerItemId);
    if (!candidate) return { failure: 'PEXELS_ITEM_NOT_FOUND' };
  } else {
    const match = matchSceneCandidates({
      visualRequirement: input.visualRequirement,
      stage: input.stage,
      candidates: pool,
      usedItemIds: input.usedItemIds,
    });
    if (!match) return { failure: 'PEXELS_NO_MATCH' };
    candidate = match.candidate;
  }
  const { bytes, mimeType } = await deps.pexels.download(candidate);
  return {
    candidate,
    bytes,
    mimeType,
    license: deps.pexels.licenseRecordFor(candidate) as unknown as Record<string, unknown>,
  };
}

/**
 * Acquire one licensed asset for a course, server-side. Tries the
 * channels in order (Envato held session first — the paid subscription —
 * unless the builder picked a specific Pexels item), writes the
 * entitlement through the fail-closed writer, and reports exactly which
 * channel served it and whether that was the fallback.
 */
export async function acquireBuilderMedia(
  db: Db,
  deps: BuilderSurfaceDeps,
  input: {
    courseId: string;
    userId: string;
    sceneId: string;
    visualRequirement: string;
    stage?: string;
    providerItemId?: string;
    preferredChannel?: 'envato' | 'pexels';
    runId?: string;
  },
): Promise<BuilderAcquireResult> {
  const attempts: BuilderChannelAttempt[] = [];
  const usedItemIds = await seedUsedItemIds(db, input.courseId);
  const order: Array<'envato' | 'pexels'> =
    input.preferredChannel === 'pexels' || (input.providerItemId && input.preferredChannel !== 'envato')
      ? ['pexels', 'envato']
      : ['envato', 'pexels'];
  const primaryChannel = order[0] === 'envato' ? 'envato-session' : 'pexels-api';

  let acquired: AcquiredAsset | null = null;
  for (const channel of order) {
    if (acquired) break;
    if (channel === 'envato') {
      const verdict = await deps.verifyEnvato(input.userId);
      await recordEnvatoSessionHealth(db, {
        ownerId: input.userId,
        verdict,
        source: 'builder-surface',
        now: deps.now(),
      });
      if (verdict.state !== 'authenticated') {
        attempts.push({
          channel: 'envato-session',
          outcome:
            verdict.state === 'not_authenticated' || verdict.state === 'no_session'
              ? 'ENVATO_SESSION_NOT_AUTHENTICATED'
              : `ENVATO_${verdict.state.toUpperCase()}`,
        });
        continue;
      }
      try {
        acquired = await deps.envato.acquireScene({
          ownerId: input.userId,
          scene: sceneIntakeFor(input),
          queries: deriveSceneQueries(input.visualRequirement),
          usedItemIds,
        });
        attempts.push({ channel: 'envato-session', outcome: 'acquired' });
      } catch (error) {
        attempts.push({
          channel: 'envato-session',
          outcome: error instanceof EnvatoSessionError ? error.code : 'ENVATO_ACQUIRE_FAILED',
        });
      }
      continue;
    }
    try {
      const result = await acquireViaPexelsForBuilder(deps, {
        visualRequirement: input.visualRequirement,
        stage: input.stage,
        providerItemId: input.providerItemId,
        usedItemIds,
      });
      if ('failure' in result) {
        attempts.push({ channel: 'pexels-api', outcome: result.failure });
      } else {
        acquired = result;
        attempts.push({ channel: 'pexels-api', outcome: 'acquired' });
      }
    } catch (error) {
      attempts.push({
        channel: 'pexels-api',
        outcome: error instanceof Error ? error.message : 'PEXELS_ACQUIRE_FAILED',
      });
    }
  }

  if (!acquired) throw new BuilderAcquireError(attempts);

  const written = await deps.writeEntitlement(db, {
    courseId: input.courseId,
    scene: {
      key: sceneIntakeFor(input).key,
      sceneId: input.sceneId,
      visualRequirement: input.visualRequirement,
    },
    acquired,
    userId: input.userId,
  });
  const servingChannel = acquired.candidate.provider === 'envato' ? 'envato-session' : 'pexels-api';
  const result: BuilderAcquireResult = {
    entitlementId: written.entitlementId,
    storagePath: written.storagePath,
    channel: servingChannel,
    provider: acquired.candidate.provider,
    providerItemId: acquired.candidate.providerItemId,
    fallbackUsed: servingChannel !== primaryChannel,
    attempts,
    runRecorded: false,
  };

  if (input.runId) {
    try {
      const { error } = await db.from('studio_run_events').insert({
        run_id: input.runId,
        event_type: 'media_acquisition.builder_acquire',
        level: 'info',
        message: `Builder acquired licensed media via ${result.channel}${result.fallbackUsed ? ' (fallback)' : ''}: ${result.provider} ${result.providerItemId}.`,
        payload: {
          channel: result.channel,
          fallbackUsed: result.fallbackUsed,
          attempts: result.attempts,
          entitlementId: result.entitlementId,
          provider: result.provider,
          providerItemId: result.providerItemId,
        },
      });
      result.runRecorded = !error;
    } catch {
      result.runRecorded = false;
    }
  }
  return result;
}
