import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  serverLicenseEvidence,
  validateServerLicenseRecord,
} from './license-record';
import type { AcquiredAsset } from './types';

/**
 * Writes a server-acquired asset into the licensed media library through the
 * exact storage shape the workspace flow uses, so the existing acceptance
 * machinery (recommendLicensedMediaForCourse, UltimatePlatformMedia) treats
 * it identically to a workspace acquisition:
 * - bytes in the course_videos bucket under licensed-library/<provider>/<itemId>/
 * - a licensed_media_entitlements row scoped to the course
 *   (metadata.courseId + referenceCourseIds)
 * - storageState 'stored_secure_library' / downloadState 'stored' /
 *   courseMediaImportState 'secure_file_handoff_complete'
 *
 * The license gate runs FIRST and fails closed: an asset without valid
 * item-level license evidence — the provider's own API record for API
 * channels, or the observed item-page evidence for the Envato session
 * channel — cannot be written. No entitlement is ever stamped licensed on
 * the strength of an assertion.
 */

type Db = SupabaseClient<any, any, any>;

export class MediaLicenseEvidenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaLicenseEvidenceError';
  }
}

function extensionForMime(mimeType: string): string {
  switch (mimeType) {
    case 'video/mp4':
      return 'mp4';
    case 'video/quicktime':
      return 'mov';
    case 'video/webm':
      return 'webm';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'jpg';
  }
}

/** Validate the acquisition's license evidence BEFORE any byte moves.
 * Returns the normalized evidence to stamp on the entitlement. */
export function assertLicenseEvidence(acquired: AcquiredAsset): {
  licenseType: string;
  licenseEvidenceUrl: string;
} {
  const { candidate, license } = acquired;
  if (candidate.provider === 'envato') {
    const itemId = typeof license.itemId === 'string' ? license.itemId : '';
    const itemUrl = typeof license.itemUrl === 'string' ? license.itemUrl : '';
    const observedAt =
      typeof license.licenseObservedAt === 'string' ? Date.parse(license.licenseObservedAt) : NaN;
    const status = typeof license.licenseVerificationStatus === 'string' ? license.licenseVerificationStatus : '';
    const banner = typeof license.licenseBanner === 'string' ? license.licenseBanner.trim() : '';
    if (
      itemId !== candidate.providerItemId ||
      !itemUrl.startsWith('https://') ||
      !itemUrl.includes(candidate.providerItemId) ||
      !Number.isFinite(observedAt) ||
      observedAt > Date.now() + 5 * 60 * 1000 ||
      !status.startsWith('verified') ||
      !banner
    ) {
      throw new MediaLicenseEvidenceError('MEDIA_LICENSE_EVIDENCE_REQUIRED_ENVATO_OBSERVATION_INCOMPLETE');
    }
    return { licenseType: 'Envato Elements', licenseEvidenceUrl: itemUrl };
  }
  const record = validateServerLicenseRecord(license, candidate.provider);
  if (!record || record.itemId !== candidate.providerItemId) {
    throw new MediaLicenseEvidenceError('MEDIA_LICENSE_EVIDENCE_REQUIRED_PROVIDER_RECORD_MISSING_OR_MISMATCHED');
  }
  const evidence = serverLicenseEvidence({
    provider: candidate.provider,
    provider_item_id: candidate.providerItemId,
    metadata: { licenseRecord: record },
  });
  if (!evidence) throw new MediaLicenseEvidenceError('MEDIA_LICENSE_EVIDENCE_REQUIRED');
  return { licenseType: record.licenseType, licenseEvidenceUrl: evidence };
}

export async function writeStoredLicensedEntitlement(
  db: Db,
  input: {
    courseId: string;
    scene: { key: string; sceneId: string; visualRequirement: string };
    acquired: AcquiredAsset;
    userId: string;
  },
): Promise<{ entitlementId: string; storagePath: string }> {
  const { acquired } = input;
  // The no-fabrication guard: evidence is validated before storage or any
  // database write happens.
  const evidence = assertLicenseEvidence(acquired);
  const { candidate } = acquired;
  const extension = extensionForMime(acquired.mimeType);
  const storagePath = `licensed-library/${candidate.provider}/${candidate.providerItemId}/${randomUUID()}.${extension}`;

  const upload = await db.storage
    .from('course_videos')
    .upload(storagePath, acquired.bytes, { contentType: acquired.mimeType, upsert: true });
  if (upload.error) {
    throw new Error(`MEDIA_STORAGE_UPLOAD_FAILED_${upload.error.message}`);
  }

  const acquiredAt = new Date().toISOString();
  const metadata: Record<string, unknown> = {
    courseId: input.courseId,
    referenceCourseIds: [input.courseId],
    scene_id: input.scene.sceneId,
    scene_key: input.scene.key,
    visual_requirements: [input.scene.visualRequirement],
    storage_bucket: 'course_videos',
    storage_path: storagePath,
    mime_type: acquired.mimeType,
    file_size: acquired.bytes.byteLength,
    duration_seconds: candidate.durationSeconds ?? null,
    source_url: candidate.itemUrl,
    title: candidate.title,
    storageState: 'stored_secure_library',
    downloadState: 'stored',
    courseMediaImportState: 'secure_file_handoff_complete',
    acquired_at: acquiredAt,
    acquisition: {
      channel: candidate.provider === 'envato' ? 'server-envato-session' : 'server-api',
      provider: candidate.provider,
      matchScore: candidate.score ?? null,
      matchReasons: candidate.matchReasons ?? [],
    },
  };
  if (candidate.provider === 'envato') {
    metadata.licenseObserved = true;
    metadata.licenseObservedAt = acquired.license.licenseObservedAt;
    metadata.licenseVerificationStatus = acquired.license.licenseVerificationStatus;
    metadata.licenseBanner = acquired.license.licenseBanner;
    metadata.license_evidence_url = evidence.licenseEvidenceUrl;
    // The acceptance predicate's observed-evidence path resolves the
    // shared Envato Elements terms URL alongside the item-level
    // observation (item id + banner + timestamp above). Without the
    // terms reference stamped, a server-written Envato entitlement
    // could never satisfy hasCourseLicense — the same field the
    // workspace flow's rows carry.
    metadata.licenseTermsUrl = 'https://elements.envato.com/license-terms';
    metadata.workspaceTarget = acquired.license.workspaceTarget ?? null;
  } else {
    metadata.licenseRecord = acquired.license;
    metadata.license_evidence_url = evidence.licenseEvidenceUrl;
  }

  const { data, error } = await db
    .from('licensed_media_entitlements')
    .upsert(
      {
        provider: candidate.provider,
        provider_item_id: candidate.providerItemId,
        item_url: candidate.itemUrl,
        title: candidate.title,
        license_type: evidence.licenseType,
        purchased_at: acquiredAt,
        metadata,
        updated_at: acquiredAt,
      },
      { onConflict: 'provider,provider_item_id' },
    )
    .select('id')
    .single();
  if (error || !data) {
    // Mirror the workspace flow's compensation: never leave an orphaned
    // object behind when the entitlement write fails.
    await db.storage.from('course_videos').remove([storagePath]).catch(() => undefined);
    throw new Error(`MEDIA_ENTITLEMENT_WRITE_FAILED_${error?.message ?? 'no_row_returned'}`);
  }
  return { entitlementId: String((data as { id: string }).id), storagePath };
}
