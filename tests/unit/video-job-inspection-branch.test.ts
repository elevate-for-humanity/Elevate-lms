import fs from 'node:fs';
import path from 'node:path';

import { needsExistingMediaInspection } from '@/lib/video/existing-media-inspection';
import { resolveExistingMediaInspectionSource, protectedLessonSource } from '@/lib/video/existing-media-source.mjs';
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
    expect(branch).toBeLessThan(source.indexOf('const repairedScript = repairInstructionalScript'));
    expect(branch).toBeLessThan(source.indexOf('const legacyCompaction = compactLegacySceneData'));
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


describe('immutable existing media source recovery', () => {
  const fingerprint = 'f'.repeat(64);
  const config = { source_fingerprint: fingerprint, narration_locked: true };
  const storyboard = {
    version: '1.0', promptHash: 'recorded-render',
    source_contract: { fingerprint },
    scenes: [{ id: 's1', subject: 'Lesson title', action: 'Explain the topic', dialogue: 'Actual narration', durationSeconds: 20 }],
    captionUrl: 'https://example.test/c.vtt', transcriptUrl: 'https://example.test/t.txt',
    narrationProviderClass: 'professional',
  };
  const job = { script: 'Actual narration', procedure_schema: storyboard, scene_data: null, quality_evidence: null };
  it('accepts the actual persisted render without re-planning', () => {
    expect(resolveExistingMediaInspectionSource(job, config).storyboard).toBe(storyboard);
  });
  it('does not manufacture source evidence for a legacy URL', () => {
    expect(() => resolveExistingMediaInspectionSource({...job, procedure_schema: null}, config))
      .toThrow('MEDIA_EXISTING_CANDIDATE_SOURCE_EVIDENCE_REQUIRED');
    expect(() => resolveExistingMediaInspectionSource(job, {...config, source_fingerprint: 'new-source'}))
      .toThrow('MEDIA_EXISTING_CANDIDATE_SOURCE_EVIDENCE_REQUIRED');
  });
  it('does not infer historical voice from the current environment', () => {
    expect(() => resolveExistingMediaInspectionSource({...job, procedure_schema: {...storyboard, narrationProviderClass: undefined}}, config))
      .toThrow('MEDIA_EXISTING_CANDIDATE_NARRATION_PROVENANCE_REQUIRED');
  });
  it('protects published or locked lesson sources without disabling draft repair', () => {
    expect(protectedLessonSource({is_published: true})).toBe(true);
    expect(protectedLessonSource({video_config: config})).toBe(true);
    expect(protectedLessonSource({status: 'draft', video_config: {}})).toBe(false);
  });
  it('does not downgrade published generation or overwrite locked source on promotion', () => {
    const queue = fs.readFileSync(path.join(process.cwd(), 'lib/video/job-queue.ts'), 'utf8');
    expect(queue).toContain("...(preserveGeneration ? {} : { generation_status: 'generating' })");
    expect(queue).toContain('...(preserveSource || result.inspectionOnly ? {} : { scene_data: result.scene_data ?? null })');
    expect(queue).toContain(".eq('video_config->>source_fingerprint', result.expectedSourceFingerprint!)");
  });
});
