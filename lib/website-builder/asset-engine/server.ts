import 'server-only';

import { requireAdminClient } from '@/lib/supabase/admin';
import { PexelsClient } from '@/lib/studio/media-acquisition/pexels-client';
import {
  EnvatoSessionAcquirer,
  StudioBrowserClient,
  verifyEnvatoHeldSession,
} from '@/lib/studio/media-acquisition/envato-session-client';
import { deriveSceneQueries } from '@/lib/studio/media-acquisition/matcher';
import type { MediaCandidate } from '@/lib/studio/media-acquisition/types';
import type { LicensedCandidate, OwnAsset, PicturePipelineDeps } from './picture-pipeline';
import { generateImageBytes } from '@/lib/ai/image-generator';
import { consumeWebsiteBuilderCredits } from '@/lib/apps/website-builder-trial';

/**
 * Production wiring for the picture pipeline — the server side of the
 * asset engine, composed from the platform's existing machinery:
 *
 * - Own uploads and stored results live in the `website-assets` bucket
 *   under {userId}/{websiteId}/…, the same ownership-embedded paths the
 *   builder's assets route writes and the publish gate classifies.
 *   Engine-stored pictures go in the `engine/` subfolder of that same
 *   prefix, so every picture the engine places is the site's own asset.
 * - The licensed tier composes the platform's two server-side channels
 *   in the order the platform's own media worker uses: Envato first —
 *   the held-session acquirer (self-healing session in the Studio
 *   browser service, verified authenticated before use, license
 *   evidence observed on the item's own page) — then the Pexels API,
 *   the channel that answers inside a request, with the provider
 *   license record captured per item. Envato's session flow runs
 *   minutes per item in the platform's drain; inside a generation
 *   request it is attempted only when the held session verifies and
 *   only a bounded number of times, time-boxed, and any failure falls
 *   through to Pexels — a builder never stops for photo access.
 */

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'asset';
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

const ENVATO_ATTEMPT_TIMEOUT_MS = 50_000;
const ENVATO_MAX_ATTEMPTS = 2;

export async function createAssetEngineDeps(input: {
  userId: string;
  /** The website the build targets (the reusable/provisioned site).
   * Licensed and generated pictures are stored under its prefix; with
   * no target site those tiers cannot store and are skipped honestly. */
  websiteId: string | null;
  /** Elevate-affiliated program builds may use library photography of
   * the program's own people; unrelated businesses may not. */
  allowPlatformPeople?: boolean;
}): Promise<Omit<PicturePipelineDeps, 'brandKit'>> {
  const admin = await requireAdminClient();
  const bucket = admin.storage.from('website-assets');
  const pexels = new PexelsClient();
  const envatoClient = new StudioBrowserClient();
  const envato = new EnvatoSessionAcquirer(envatoClient);

  const pexelsCandidates = new Map<string, MediaCandidate>();
  const envatoBytes = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  let envatoAttempts = 0;
  let envatoVerdict: Awaited<ReturnType<typeof verifyEnvatoHeldSession>> | null = null;

  const publicUrl = (path: string) => bucket.getPublicUrl(path).data.publicUrl;

  const upload = async (path: string, bytes: Uint8Array, contentType: string): Promise<{ url: string }> => {
    const { error } = await bucket.upload(path, bytes, { contentType, cacheControl: '31536000', upsert: true });
    if (error) throw new Error(`ASSET_ENGINE_STORE_FAILED: ${error.message}`);
    return { url: publicUrl(path) };
  };

  const listOwnAssets = async (): Promise<OwnAsset[]> => {
    if (!input.websiteId) return [];
    const prefix = `${input.userId}/${input.websiteId}`;
    const assets: OwnAsset[] = [];
    const walk = async (folder: string, depth: number): Promise<void> => {
      const { data, error } = await bucket.list(folder, { limit: 200 });
      if (error || !data) return;
      for (const entry of data) {
        const path = `${folder}/${entry.name}`;
        if (entry.id) {
          if (/\.(?:jpe?g|png|webp|gif|svg)$/i.test(entry.name)) assets.push({ url: publicUrl(path), name: entry.name });
        } else if (depth < 2) {
          await walk(path, depth + 1);
        }
      }
    };
    await walk(prefix, 0);
    return assets;
  };

  const searchEnvato = async (brief: string): Promise<LicensedCandidate[]> => {
    if (!input.websiteId || envatoAttempts >= ENVATO_MAX_ATTEMPTS) return [];
    envatoAttempts += 1;
    const attempt = (async (): Promise<LicensedCandidate[]> => {
      if (!envatoVerdict) envatoVerdict = await verifyEnvatoHeldSession(envatoClient, input.userId);
      if (envatoVerdict.state !== 'authenticated') return [];
      const acquired = await envato.acquireScene({
        ownerId: input.userId,
        scene: {
          key: `website-builder:${input.websiteId}`,
          courseId: '',
          competencyId: '',
          lessonId: null,
          sceneId: `site:${slugify(brief)}`,
          label: 'Website picture',
          stage: 'website',
          visualRequirement: brief,
          reason: 'website-builder picture pipeline',
        },
        queries: deriveSceneQueries(brief),
        usedItemIds: new Set<string>(),
      });
      // The session flow is the platform's video-first channel: a
      // non-image acquisition cannot fill a picture slot, and is not
      // dressed up as one.
      if (!acquired.mimeType.startsWith('image/')) return [];
      const key = `${acquired.candidate.provider}:${acquired.candidate.providerItemId}`;
      envatoBytes.set(key, { bytes: acquired.bytes, mimeType: acquired.mimeType });
      return [{
        provider: 'envato',
        providerItemId: acquired.candidate.providerItemId,
        title: acquired.candidate.title,
        itemUrl: acquired.candidate.itemUrl,
        license: acquired.license,
      }];
    })();
    const timeout = new Promise<LicensedCandidate[]>((resolve) => {
      setTimeout(() => resolve([]), ENVATO_ATTEMPT_TIMEOUT_MS);
    });
    return Promise.race([attempt.catch(() => [] as LicensedCandidate[]), timeout]);
  };

  const searchLicensed = async (brief: string): Promise<LicensedCandidate[]> => {
    const fromEnvato = await searchEnvato(brief);
    if (fromEnvato.length) return fromEnvato;
    if (!(await pexels.configured().catch(() => false))) return [];
    const queries = deriveSceneQueries(brief);
    const results: LicensedCandidate[] = [];
    const seen = new Set<string>();
    for (const query of queries.slice(0, 2)) {
      const photos = await pexels.searchPhotos(query, 8).catch(() => [] as MediaCandidate[]);
      for (const photo of photos) {
        const key = `pexels:${photo.providerItemId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pexelsCandidates.set(key, photo);
        results.push({
          provider: 'pexels',
          providerItemId: photo.providerItemId,
          title: photo.title,
          itemUrl: photo.itemUrl,
          license: pexels.licenseRecordFor(photo) as unknown as Record<string, unknown>,
        });
      }
      if (results.length >= 6) break;
    }
    return results;
  };

  const storeLicensed = async (candidate: LicensedCandidate): Promise<{ url: string }> => {
    if (!input.websiteId) throw new Error('ASSET_ENGINE_NO_TARGET_SITE');
    const key = `${candidate.provider}:${candidate.providerItemId}`;
    if (candidate.provider === 'envato') {
      const held = envatoBytes.get(key);
      if (!held) throw new Error('ASSET_ENGINE_ENVATO_BYTES_MISSING');
      const ext = IMAGE_EXTENSIONS[held.mimeType] || 'jpg';
      return upload(`${input.userId}/${input.websiteId}/engine/envato-${candidate.providerItemId}.${ext}`, held.bytes, held.mimeType);
    }
    const media = pexelsCandidates.get(key);
    if (!media) throw new Error('ASSET_ENGINE_PEXELS_CANDIDATE_MISSING');
    const downloaded = await pexels.download(media);
    const ext = IMAGE_EXTENSIONS[downloaded.mimeType] || 'jpg';
    return upload(`${input.userId}/${input.websiteId}/engine/pexels-${candidate.providerItemId}.${ext}`, downloaded.bytes, downloaded.mimeType);
  };

  const storeCreated = async (brief: string, nameHint: string): Promise<{ url: string }> => {
    if (!input.websiteId) throw new Error('ASSET_ENGINE_NO_TARGET_SITE');
    // The shared creation core (lib/ai/image-generator.ts
    // generateImageBytes): the platform creates the picture for
    // this brief, bytes captured at creation. Metering is the
    // builder's own existing price — WEBSITE_BUILDER_CREDIT_COSTS
    // .image_generation (40 builder credits), charged through the
    // generic debit that existed unwired until now; a customer
    // who cannot cover it falls through to the brand-artwork
    // tier (the debit is taken only after the picture exists,
    // and the picture is stored only when the debit lands).
    const created = await generateImageBytes(brief, { size: '1792x1024' });
    const credit = await consumeWebsiteBuilderCredits(admin, input.userId, 'image_generation');
    if (!credit.allowed) throw new Error('ASSET_ENGINE_IMAGE_GENERATION_NOT_COVERED');
    const ext = IMAGE_EXTENSIONS[created.contentType] || 'png';
    const path = `${input.userId}/${input.websiteId}/engine/created-${slugify(nameHint)}-${hashText(brief)}.${ext}`;
    return upload(path, created.bytes, created.contentType);
  };

  const storeGenerated = async (svg: string, nameHint: string): Promise<{ url: string }> => {
    if (!input.websiteId) throw new Error('ASSET_ENGINE_NO_TARGET_SITE');
    const path = `${input.userId}/${input.websiteId}/engine/graphic-${slugify(nameHint)}-${hashText(svg)}.svg`;
    return upload(path, new TextEncoder().encode(svg), 'image/svg+xml');
  };

  return {
    listOwnAssets,
    searchLicensed,
    storeLicensed,
    storeGenerated,
    storeCreated,
    allowPlatformPeople: input.allowPlatformPeople === true,
  };
}
