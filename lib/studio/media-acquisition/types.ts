import type { SceneMediaIntake } from '@/lib/ultimate-course-builder/worker/scene-media-intake';

export type { SceneMediaIntake };

/** A licensed asset candidate produced by a server-side provider channel.
 * Every candidate must carry the provider's own item identity and page URL;
 * a candidate without them can never become an entitlement. */
export type MediaCandidate = {
  provider: string;
  providerItemId: string;
  title: string;
  /** Canonical item page on the provider's own site. */
  itemUrl: string;
  /** Direct file URL the provider's API returned for this item. */
  downloadUrl: string;
  mimeType: string;
  kind: 'video' | 'image';
  durationSeconds?: number;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  creatorName?: string;
  creatorUrl?: string;
  /** Score assigned by the matcher against the scene requirement. */
  score?: number;
  matchReasons?: string[];
};

export type AcquiredAsset = {
  candidate: MediaCandidate;
  bytes: Uint8Array;
  mimeType: string;
  /** Channel-specific license evidence captured at acquisition time. For
   * server-API providers this is the provider license record; for the Envato
   * session channel it is the observed item-detail evidence. */
  license: Record<string, unknown>;
};

export type SceneOutcomeStatus =
  | 'acquired'
  | 'browser_channel_required'
  | 'channel_error';

export type SceneOutcome = {
  sceneKey: string;
  sceneId: string;
  status: SceneOutcomeStatus;
  channel?: string;
  entitlementId?: string;
  providerItemId?: string;
  /** Human-readable, named reason. Required for every non-acquired scene:
   * a scene never stays unexplained. */
  reason?: string;
  /** True when a later drain may legitimately retry this scene. */
  retryable?: boolean;
};

export type MediaAcquisitionRunSummary = {
  runId: string;
  courseId: string;
  scenesTotal: number;
  acquired: number;
  browserChannelRequired: number;
  channelErrors: number;
  attached: number;
  outcomes: SceneOutcome[];
};
