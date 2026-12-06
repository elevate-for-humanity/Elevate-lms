import { describe, expect, it, vi } from 'vitest';
import { UltimateBuildRunner } from '../../lib/ultimate-course-builder/core/build-runner';
import { runUltimateCourse } from '../../lib/ultimate-course-builder/core/full-course-runner';
import { ULTIMATE_BUILD_STEPS, type UltimateBuildStep } from '../../lib/ultimate-course-builder/core/types';
import { fixtureCheckpoint } from '../fixtures/ultimate-contract';

const profile: any = { id: 'source', title: 'Course', competencies: [{ id: 'first', type: 'knowledge' }] };
const mediaSteps = ULTIMATE_BUILD_STEPS.slice(0, ULTIMATE_BUILD_STEPS.indexOf('lesson_film_render') + 1);

function mediaAttempt(options: { corruption?: 'input' | 'output', preview?: boolean, recovered?: UltimateBuildStep[], writeError?: boolean, whole?: boolean } = {}) {
  const passedSteps = options.whole ? [...ULTIMATE_BUILD_STEPS] : mediaSteps;
  const artifacts = fixtureCheckpoint(profile, passedSteps.length);
  if (options.corruption === 'input') artifacts.synchronization.contractEvidence.inputHash = 'stale-input';
  if (options.corruption === 'output') artifacts.synchronization.timeline.segments[0].endSeconds = -1;
  const recordStep = vi.fn(async (row: any) => {
    if (options.writeError && row.state === 'passed') throw new Error('ULTIMATE_JOB_LEASE_LOST');
  });
  const finishLesson = vi.fn();
  const persistence: any = {
    loadLessonCheckpoint: async () => ({ artifacts, passedSteps, findings: [], recoveredSteps: options.recovered ?? ['synchronization'] }),
    updateBuild: vi.fn(), createLesson: async () => ({ id: 'lesson' }), finishLesson, recordStep, recordFinding: vi.fn(),
  };
  const execution = runUltimateCourse({
    buildId: 'build', courseId: 'course', targetLessonBuildId: 'lesson', targetCompetencyId: 'first', maxLessons: 1,
    profile, renderPreviewOnly: options.preview, startAtStep: 'visual_assignment', stopAfterStep: 'lesson_film_render',
  }, () => new UltimateBuildRunner({}), persistence);
  return { execution, recordStep, finishLesson, artifacts };
}

describe('media role handoff for a certified synchronization checkpoint', () => {
  it('persists the recovered producer before the media handoff and leaves QA for its worker', async () => {
    const { execution, recordStep, finishLesson, artifacts } = mediaAttempt({ recovered: ['synchronization', 'finished_media_qa'] });
    const result = await execution;
    expect(result.stageReady).toBe(true);
    expect(result.completed).toBe(false);
    expect(recordStep.mock.calls).toEqual([[{ lessonBuildId: 'lesson', step: 'synchronization', state: 'passed', artifacts: artifacts.synchronization, findings: [] }]]);
    expect(recordStep.mock.invocationCallOrder[0]).toBeLessThan(finishLesson.mock.invocationCallOrder[0]);
  });

  it.each(['input', 'output'] as const)('rejects a changed producer %s certificate', async corruption => {
    const { execution, recordStep } = mediaAttempt({ corruption });
    expect((await execution).stageReady).toBe(false);
    expect(recordStep.mock.calls.some(([row]) => row.step === 'synchronization' && row.state === 'passed')).toBe(false);
  });

  it('does not reconcile during an owner preview', async () => {
    const { execution, recordStep } = mediaAttempt({ preview: true });
    await execution;
    expect(recordStep).not.toHaveBeenCalled();
  });

  it('propagates loss of the worker lease instead of completing a handoff', async () => {
    const { execution } = mediaAttempt({ writeError: true });
    await expect(execution).rejects.toThrow('ULTIMATE_JOB_LEASE_LOST');
  });

  it('reconciles a recovered producer even when all later artifacts are available', async () => {
    const { execution, recordStep } = mediaAttempt({ whole: true });
    expect((await execution).stageReady).toBe(true);
    expect(recordStep.mock.calls.map(([r]) => r.step)).toEqual(['synchronization']);
  });
});
