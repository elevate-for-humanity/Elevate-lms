import { SceneAssignments } from '../../lib/ultimate-course-builder/instructional/scene-assignments'; import { NarrationCue, VisualEvent } from '../../lib/ultimate-course-builder/film/master-timeline'; import { canRelease } from '../../lib/ultimate-course-builder/quality/release-gate'; describe('SceneAssignments', () => {
  test('correctly assigns narration cues to visual events', () => {
    const narrationCues: NarrationCue[] = [
      { id: 'cue1', objectiveId: 'obj1', text: 'Question for learner?', start: 0, end: 5 },
      { id: 'cue2', objectiveId: 'obj2', text: 'Answer to question', start: 6, end: 10 },
    ];
    const visualEvents: VisualEvent[] = [
      { id: 'event1', cueId: 'cue1', src: 'video1.mp4', start: 0, end: 5, kind: 'video', transition: 'cut', loop: false },
      { id: 'event2', cueId: 'cue2', src: 'video2.mp4', start: 6, end: 10, kind: 'video', transition: 'cut', loop: false },
    ];
    const validationResult = validateMasterTimeline(narrationCues, visualEvents);
    expect(validationResult.pass).toBe(true);
    expect(canRelease(validationResult)).toBe(true);
  });
});