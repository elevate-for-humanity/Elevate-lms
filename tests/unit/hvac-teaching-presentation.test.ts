// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HVAC_PRACTICE_LESSONS } from '@/lib/lms/hvac-workbook-contract';
import { isHvacTeachingLesson, orderHvacTeachingLessons } from '@/lib/lms/hvac-teaching-order.mjs';

const modules = [
  { id: 'second-module', order_index: 2, is_published: true },
  { id: 'first-module', order_index: 1, is_published: true },
  { id: 'draft-module', order_index: 0, is_published: false },
];
const excluded = new Set(HVAC_PRACTICE_LESSONS.map(row => String(row.id)));
const row = (id: string, module: string, order: number, type = 'video', published = true) => ({
  id, module_id: module, order_index: order, lesson_type: type, is_published: published,
});
describe('classroom presentation order', () => {
  it('places Lesson 1 first even when its video has no source; does not choose based on learner progress', () => {
    const lessons = [
      row('second-mod', 'second-module', 1),
      row('next-lesson', 'first-module', 2),
      { ...row('lesson-one', 'first-module', 1), video_url: null },
    ];
    expect(orderHvacTeachingLessons(modules, lessons, excluded).map(lesson => lesson.id))
      .toEqual(['lesson-one', 'next-lesson', 'second-mod']);
  });
  it('does not offer assessments, practice exams, unpublished lessons or unpublished modules', () => {
    const lessons = [
      row('lesson-one', 'first-module', 1),
      row('lesson-draft', 'first-module', 2, 'video', false),
      row('in-draft-module', 'draft-module', 0),
      row('ordinary-quiz', 'first-module', 3, 'knowledge_quiz'),
      row(HVAC_PRACTICE_LESSONS[0].id, 'first-module', 4),
    ];
    expect(orderHvacTeachingLessons(modules, lessons, excluded).map(lesson => lesson.id))
      .toEqual(['lesson-one']);
    expect(isHvacTeachingLesson(lessons[3], excluded)).toBe(false);
    expect(isHvacTeachingLesson(lessons[4], excluded)).toBe(false);
  });
  it('reauthorizes protected media and never records progress in the presentation', () => {
    const api = readFileSync('apps/lms/app/programs/hvac-technician/teach/media/[lessonId]/route.ts','utf8');
    const helpers = readFileSync('lib/lms/hvac-teaching-presentation.ts','utf8');
    const player = readFileSync('components/lms/HvacClassroomPlayer.tsx','utf8');
    expect(helpers).toContain('getInstructorCurriculumLicenseStatus(db, user.id, { courseId })');
    expect(api.indexOf('await requireHvacTeachingAccess()')).toBeLessThan(api.indexOf('await loadHvacTeachingMedia('));
    expect(helpers).toContain(".eq('course_id', courseId).eq('id', lessonId).eq('is_published', true)");
    expect(api).not.toContain('export async function POST');
    expect(player).toContain('useState(0)');
    expect(player).toContain('openLesson(index + 1, true)');
    expect(player).not.toMatch(/fetch\(|lesson_progress|localStorage|InteractiveVideoPlayer/);
  });
});
