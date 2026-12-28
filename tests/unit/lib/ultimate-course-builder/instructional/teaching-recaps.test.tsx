import { addFreshTeachingRecaps } from '@/lib/ultimate-course-builder/instructional/google-lesson-author';
import { repeatedTeachingSegments } from '@/lib/video/instructional-quality-gate';
import { MODEL_DEFAULTS } from '@/lib/ai/model-defaults';
import { subjectTeachingRequirements, assertRtiSubjectTeaching } from './rti-teaching-policy.mjs';
import { reportCourseProgress } from '../worker/progress-watch.mjs';
import { generateVertexLessonJson } from './google-lesson-author';
import { contractHash } from '../core/lesson-contract';

describe('addFreshTeachingRecaps', () => {
  it('throws NARRATION_DUPLICATION when segments are repeated', async () => {
    const blueprint = {
      segments: [
        { text: 'Segment 1' },
        { text: 'Segment 2' },
        { text: 'Segment 1' } // Repeated segment
      ]
    };

    expect(() => addFreshTeachingRecaps(blueprint, {}, [], generateVertexLessonJson)).toThrow('NARRATION_DUPLICATION');
  });
});