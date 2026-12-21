import { describe, it, expect } from 'vitest';
import { editorReleaseTarget, isTargetedCourseJob } from '@/lib/ultimate-course-builder/worker/process-job';

describe('automatic release after the editor completes a lesson', () => {
  const target = { competencyId: 'a', lessonBuildId: 'one' };
  const profile = { ownerPaused: false, publicationPolicy: 'automatic-quality-verified', publishCompletedLessons: true };
  const passed = { completed: true, lessons: [target] };

  it('releases only the selected lesson', () => {
    expect(editorReleaseTarget({competencyId:'a'},profile,passed)).toEqual(target);
    expect(editorReleaseTarget({lessonBuildId:'one'},profile,passed)).toEqual(target);
    expect(() => editorReleaseTarget({competencyId:'b'},profile,passed)).toThrow('TARGET_MISMATCH');
    expect(() => editorReleaseTarget(target,profile,{...passed,lessons:[target,target]})).toThrow('TARGET_MISMATCH');
  });

  it('keeps incomplete work, previews, review-only sources and pauses private', () => {
    const recovered = { ...profile, existingLessonSourceRecovery:{publicationApproved:true} };
    expect(editorReleaseTarget(target,recovered,passed)).toBeUndefined();
    expect(editorReleaseTarget(target,{...profile,ownerPaused:true},passed)).toBeUndefined();
    expect(editorReleaseTarget(target,{...profile,publishCompletedLessons:false},passed)).toBeUndefined();
    expect(editorReleaseTarget(target,profile,{...passed,completed:false})).toBeUndefined();
    expect(editorReleaseTarget(target,profile,{...passed,previewReady:true})).toBeUndefined();
    expect(editorReleaseTarget({...target,acceptance:true},profile,passed)).toBeUndefined();
    expect(editorReleaseTarget({...target,ownerPreview:true},profile,passed)).toBeUndefined();
    expect(editorReleaseTarget({},profile,passed)).toBeUndefined();
  });
});

describe('targeted production scope', () => {
  it.each([
    { competencyId: 'barber-a' },
    { lessonBuildId: 'saved-lesson' },
    { acceptance: true },
    { ownerPreview: true },
  ])('keeps an exact lesson request out of course coordination: %j', payload => {
    expect(isTargetedCourseJob({ parallelAutopilotStart: true, ...payload })).toBe(true);
  });
  it('allows an ordinary course coordinator to process the full plan', () => {
    expect(isTargetedCourseJob({ parallelAutopilotStart: true })).toBe(false);
  });
});
