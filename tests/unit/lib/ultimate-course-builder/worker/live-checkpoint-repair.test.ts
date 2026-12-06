import { describe, expect, it } from 'vitest';
import { checkpointRepairPayload } from '@/lib/ultimate-course-builder/worker/live-checkpoint-repair';
import { preservedCourseCursor } from '@/lib/ultimate-course-builder/worker/preserve-completed.mjs';

// Corrected form of the regression test PARIS generated for repair
// 56d32f55-51dc-4770-b307-22a3aaff5959 (candidate e71599185b), which
// failed independent validation in run 47571416664: the generated test
// imported preservedCourseCursor from live-checkpoint-repair — which
// does not export it; the function lives in preserve-completed.mjs —
// through a bare 'lib/...' specifier that vitest cannot resolve, and
// the candidate's module change referenced an undefined `payload`
// variable inside checkpointRepairPayload. This version imports both
// functions from their real modules and asserts their real contracts.

describe('checkpointRepairPayload', () => {
  it('keeps separate repairs and preserves the earliest dependent producer', () => {
    const first = checkpointRepairPayload(
      { payload: { nextCompetencyIndex: 4, kept: true } },
      { competencyId: 'a', fromStep: 'instructor_script' },
      2,
    );
    const next = checkpointRepairPayload(
      { pending_dependency_resume: first },
      { competencyId: 'a', fromStep: 'finished_media_qa' },
      2,
    );
    const last = checkpointRepairPayload(
      { pending_dependency_resume: next },
      { competencyId: 'b', fromStep: 'lesson_film_render' },
      3,
    );
    expect(last.nextCompetencyIndex).toBe(2);
    expect(last.kept).toBe(true);
    expect(last.pendingCheckpointRepairs.a.fromStep).toBe('instructor_script');
    expect(last.pendingCheckpointRepairs.b).toBeTruthy();
  });
});

describe('preservedCourseCursor', () => {
  it('honors an explicit checkpoint repair instead of silently skipping it', () => {
    const payload = {
      nextCompetencyIndex: 0,
      checkpointRepair: { competencyId: 'one', fromStep: 'lesson_film_render' },
    };
    const profile = { competencies: [{ id: 'one' }], canonicalLessonIds: {} };
    expect(preservedCourseCursor(profile, payload, [], [])).toBe(payload);
  });

  it('advances the cursor past a published, approved, completed lesson', () => {
    const profile = {
      competencies: [{ id: 'one' }, { id: 'two' }, { id: 'three' }],
      canonicalLessonIds: { one: 'l1', two: 'l2' },
    };
    const published = {
      id: 'l1',
      status: 'published',
      is_published: true,
      approved: true,
      video_status: 'complete',
      media_quality_status: 'approved',
      video_url: 'saved.mp4',
      video_job_id: 'job',
    };
    const result = preservedCourseCursor(
      profile,
      { nextCompetencyIndex: 0 },
      [published],
      [],
    );
    expect(result.nextCompetencyIndex).toBe(1);
    expect(result.repairCompetencyId).toBeUndefined();
  });
});
