import { NarrationCue } from '../../lib/ultimate-course-builder/film/shot-planner';
import { planShotCoverage } from '../../lib/ultimate-course-builder/quality/narration-quality';

describe('Narration Quality', () => {
  test('knowledge check scene asks the learner a question', () => {
    const cues: NarrationCue[] = [
      { start: 0, end: 5, kind: 'knowledge-check' },
      { start: 6, end: 10, kind: 'narration' }
    ];

    const result = planShotCoverage(cues);

    expect(result).toContain(
      { start: 0, end: 5, kind: 'knowledge-check', question: 'What is the correct answer?' }
    );
  });
});