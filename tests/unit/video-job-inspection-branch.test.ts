import fs from 'node:fs';
import path from 'node:path';

import { needsExistingMediaInspection } from '@/lib/video/existing-media-inspection';
import { MEDIA_QUALITY_GATE_VERSION, type MediaQualityEvidence } from '@/lib/video/media-quality-gate';

const completeEvidence = {
  gateVersion: MEDIA_QUALITY_GATE_VERSION,
  mediaSha256: 'a'.repeat(64),
  captionUrl: 'https://example.test/captions.vtt',
  transcriptUrl: 'https://example.test/transcript.txt',
} as MediaQualityEvidence;

describe('needsExistingMediaInspection', () => {
  it('does not inspect a job with no durable candidate URL', () => {
    expect(needsExistingMediaInspection({ video_url: null, quality_evidence: null })).toBe(false);
    expect(needsExistingMediaInspection({ video_url: '  ', quality_evidence: null })).toBe(false);
  });

  it('inspects a candidate whose evidence was never minted', () => {
    expect(
      needsExistingMediaInspection({ video_url: 'https://example.test/v.mp4', quality_evidence: null }),
    ).toBe(true);
    expect(
      needsExistingMediaInspection({
        video_url: 'https://example.test/v.mp4',
        quality_evidence: {} as MediaQualityEvidence,
      }),
    ).toBe(true);
  });

  it('inspects a candidate whose evidence came from an older gate', () => {
    expect(
      needsExistingMediaInspection({
        video_url: 'https://example.test/v.mp4',
        quality_evidence: { ...completeEvidence, gateVersion: 'media-quality-v7' } as MediaQualityEvidence,
      }),
    ).toBe(true);
  });

  it('inspects a current-gate candidate missing a required evidence key', () => {
    const { captionUrl: _captionUrl, ...missingCaption } = completeEvidence;
    expect(
      needsExistingMediaInspection({
        video_url: 'https://example.test/v.mp4',
        quality_evidence: missingCaption as MediaQualityEvidence,
      }),
    ).toBe(true);
  });

  it('does not inspect a candidate with complete current-gate evidence', () => {
    expect(
      needsExistingMediaInspection({
        video_url: 'https://example.test/v.mp4',
        quality_evidence: completeEvidence,
      }),
    ).toBe(false);
  });
});

describe('process-video-job inspection branch wiring', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'lib/video/process-video-job.ts'),
    'utf8',
  );

  it('branches on the inspection predicate before any re-render', () => {
    const branch = source.indexOf('if (needsExistingMediaInspection(job))');
    const render = source.indexOf('const result = await renderStoryboardVideo({');
    expect(branch).toBeGreaterThan(-1);
    expect(render).toBeGreaterThan(-1);
    expect(branch).toBeLessThan(render);
  });

  it('runs the quality gate against the existing URL and completes through markComplete', () => {
    const branchStart = source.indexOf('if (needsExistingMediaInspection(job))');
    const branch = source.slice(branchStart, source.indexOf('return;', branchStart));
    expect(branch).toContain('videoUrl: existingVideoUrl');
    expect(branch).toContain('quality_evidence: inspectionEvidence');
    expect(branch).toContain('await markComplete(');
    expect(branch).not.toContain('renderStoryboardVideo');
  });
});
