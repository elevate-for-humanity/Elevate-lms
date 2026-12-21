// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { getAllBlueprints } from '@/lib/curriculum/blueprints';
import { buildAuthoredCoursePackage } from '@/lib/course-factory/authored-content-compiler';
import { validateBlueprint } from '@/lib/course-factory/validator';
import { assessmentQuestionIssues } from '@/lib/course-builder/assessment-validation';
import {
  blueprintSourcePlan,
  requestCanonicalGeneration,
} from '@/lib/ultimate-course-builder/core/generation-request';
import { validateSyllabusPlan } from '@/lib/ultimate-course-builder/authoring/syllabus-plan';
import { startCanonicalCourse } from '@/lib/ultimate-course-builder/core/start-course';
vi.mock('@/lib/ultimate-course-builder/core/generation-control', () => ({
  assertCourseBuilderGenerationEnabled: vi.fn(),
}));
vi.mock('@/lib/ultimate-course-builder/core/start-course', () => ({
  startCanonicalCourse: vi.fn(async () => Response.json({ ok: true })),
}));

it.each(['automotive-technician', 'diesel-mechanic'])(
  'loads one complete source for %s',
  async (slug) => {
    const all = (await getAllBlueprints()).filter((b) => b.programSlug === slug);
    expect(all).toHaveLength(1);
    const b = all[0]!;
    const plan = blueprintSourcePlan(b);
    expect(validateSyllabusPlan(plan), String(plan.text.length)).toBe(true);
    const compiled = buildAuthoredCoursePackage(b, b.title!);
    const result = validateBlueprint(compiled, { requireGeneratedContent: true });
    expect(result.errors).toEqual([]);
    const lessons = compiled.modules.flatMap((m) => m.lessons!);
    expect(lessons.filter((l) => l.stepType === 'lesson')).toHaveLength(10);
    expect(lessons.filter((l) => l.stepType === 'lab')).toHaveLength(b.expectedModuleCount);
    const exam = lessons.at(-1)!;
    expect(exam.stepType).toBe('exam');
    expect(new Set(exam.quizQuestions!.map((q) => q.question)).size).toBe(30);
    expect(exam.quizQuestions!.flatMap(assessmentQuestionIssues)).toEqual([]);
    for (const mod of compiled.modules)
      expect(mod.lessons!.some((l) => l.stepType === 'quiz' || l.stepType === 'exam')).toBe(true);
  },
);

it('routes a slug-only request to the existing automotive outline, keeping its ID', async () => {
  const outline = {
    id: 'existing',
    program_id: 'auto',
    slug: 'automotive-technician-curriculum-development',
    title: 'old outline',
  };
  const db = {
    from(table: string) {
      return {
        select: () => ({
          eq: (key: string, value: string) => ({
            single: async () => ({
              data: { id: 'auto', title: 'Automotive Technician', slug: 'automotive-technician' },
            }),
            maybeSingle: async () => {
              expect([table, key, value]).toEqual(['courses', 'program_id', 'auto']);
              return { data: outline };
            },
          }),
        }),
      };
    },
  };
  const r = await requestCanonicalGeneration(
    db as any,
    { programSlug: 'automotive-technician' },
    'actor',
  );
  expect(r.courseId).toBe('existing');
  expect(startCanonicalCourse).toHaveBeenCalledWith(
    db,
    expect.objectContaining({
      title: 'Automotive Technician',
      courseId: 'existing',
      syllabusPlan: expect.objectContaining({ modules: expect.any(Array) }),
    }),
    'actor',
  );
});
