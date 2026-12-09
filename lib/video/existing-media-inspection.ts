import { MEDIA_QUALITY_GATE_VERSION, type MediaQualityEvidence } from './media-quality-gate';

/**
 * A claimed job that already carries a durable video candidate (persisted by
 * markCandidate) must not be re-rendered merely because its quality evidence
 * is missing or stale. The claim RPC's inspection candidate class only
 * claims such rows; this predicate is the worker-side mirror of that class,
 * so the two never drift apart:
 *
 * - a video_url is present, and
 * - quality_evidence is absent/empty, was minted by an older gate version,
 *   or lacks the keys verified completion requires (mediaSha256,
 *   captionUrl, transcriptUrl).
 *
 * Rows whose evidence already satisfies the current gate return false and
 * keep the ordinary render flow.
 */
export function needsExistingMediaInspection(job: {
  video_url: string | null;
  quality_evidence: MediaQualityEvidence | null;
}): boolean {
  if (!job.video_url || !job.video_url.trim()) return false;
  const evidence = job.quality_evidence;
  if (!evidence || typeof evidence !== 'object') return true;
  if (evidence.gateVersion !== MEDIA_QUALITY_GATE_VERSION) return true;
  return !(evidence.mediaSha256 && evidence.captionUrl && evidence.transcriptUrl);
}
