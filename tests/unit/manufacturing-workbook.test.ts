import { describe, expect, it } from 'vitest';
import { ensureCourseAssessmentLesson, isGeneratedCourseAssessmentLesson } from '@/lib/ultimate-course-builder/release/course-assessment-lesson.mjs';
import { loadLessonWorkbook, hasRequiredLessonWorkbook } from '@/lib/lms/lesson-workbook';
import {
  MANUFACTURING_COURSE_ID,
  MANUFACTURING_WORKBOOK_SLUG,
  MANUFACTURING_RESPONSE_FIELDS,
} from '@/lib/lms/manufacturing-workbook-contract';

function fixture({ allowed = true, reviewed = true, missingSection = false } = {}) {
  const answers = Object.fromEntries(
    MANUFACTURING_RESPONSE_FIELDS.map((field) => [
      field,
      'An explanation of this task and my work.',
    ]),
  );
  const records: Record<string, any> = {
    course_lessons: { slug: 'forklift-01', lesson_type: 'lesson', is_required: true },
    digital_workbooks: {
      id: 'workbook',
      slug: MANUFACTURING_WORKBOOK_SLUG,
      title: 'Manufacturing workbook',
      program_id: 'program',
    },
    digital_workbook_sections: missingSection
      ? null
      : {
          id: 'section',
          workbook_id: 'workbook',
          lesson_id: 'lesson',
          prompts: ['One', 'Two', 'Three'],
        },
    digital_workbook_responses: { section_id: 'section', answers, reviewed, version: 1 },
  };
  const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  let rpcCalls = 0;
  const db: any = {
    from(table: string) {
      const entry = { table, filters: [] as Array<[string, unknown]> };
      calls.push(entry);
      const q: any = {
        select: () => q,
        eq: (key: string, value: unknown) => {
          entry.filters.push([key, value]);
          return q;
        },
        in: (key: string, value: unknown) => {
          entry.filters.push([key, value]);
          return q;
        },
        maybeSingle: async () => ({ data: records[table], error: null }),
        then: (resolve: any) =>
          resolve({ data: Array.isArray(records[table]) ? records[table] : records[table] ? [records[table]] : [], error: null }),
      };
      return q;
    },
    rpc: async (name: string, input: any) => {
      expect(name).toBe('can_edit_digital_workbook');
      expect(input).toEqual({ p_workbook_id: 'workbook' });
      rpcCalls++;
      return { data: allowed, error: null };
    },
  };
  return { db, records, calls, answers, rpcCalls: () => rpcCalls };
}

describe('manufacturing lesson workbook integration', () => {
  it('loads only the designated course workbook and matching lesson through the existing access RPC', async () => {
    const f = fixture();
    const loaded = await loadLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner');
    expect(loaded).toMatchObject({
      readOnly: false,
      requiredForCompletion: true,
      accountId: 'learner',
      section: { lesson_id: 'lesson', course_id: MANUFACTURING_COURSE_ID },
    });
    expect(f.calls.find((call) => call.table === 'digital_workbooks')?.filters).toContainEqual(['slug', MANUFACTURING_WORKBOOK_SLUG]);
    expect(f.calls.find((call) => call.table === 'digital_workbook_sections')?.filters).toContainEqual(['lesson_id', 'lesson']);
    expect(f.calls.find((call) => call.table === 'digital_workbook_responses')?.filters).toContainEqual(['user_id', 'learner']);
    expect(f.rpcCalls()).toBe(1);
  });
  it('keeps a denied learner read-only and administrator preview free of learner answer reads', async () => {
    const denied = fixture({ allowed: false });
    expect(
      (await loadLessonWorkbook(denied.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner'))?.readOnly,
    ).toBe(true);
    const preview = fixture();
    expect(
      (await loadLessonWorkbook(preview.db, MANUFACTURING_COURSE_ID, 'lesson', undefined, true))
        ?.readOnly,
    ).toBe(true);
    expect(preview.calls.map((call) => call.table)).not.toContain('digital_workbook_responses');
    expect(preview.rpcCalls()).toBe(0);
  });
  it('requires all five saved response fields and chapter review before online lesson completion', async () => {
    const complete = fixture();
    expect(
      await hasRequiredLessonWorkbook(complete.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner'),
    ).toBe(true);
    const incomplete = fixture();
    incomplete.answers.practice2 = ' ';
    expect(
      await hasRequiredLessonWorkbook(incomplete.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner'),
    ).toBe(false);
    const unreviewed = fixture({ reviewed: false });
    expect(
      await hasRequiredLessonWorkbook(unreviewed.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner'),
    ).toBe(false);
  });
  it('fails closed when a required manufacturing chapter is missing and leaves other courses unchanged', async () => {
    const f = fixture({ missingSection: true });
    await expect(
      loadLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner'),
    ).rejects.toThrow('Matching workbook chapter');
    await expect(
      hasRequiredLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner'),
    ).rejects.toThrow('Matching workbook chapter');
    // Generic loader (2026-12-12): a non-designated course whose lesson has
    // a linked workbook section loads it (CNA/CDL), never gating completion.
    const other = fixture();
    const generic = await loadLessonWorkbook(other.db, 'unrelated-course', 'lesson', 'learner');
    expect(generic).toMatchObject({ requiredForCompletion: false, readOnly: false });
    expect(await hasRequiredLessonWorkbook(other.db, 'unrelated-course', 'lesson', 'learner')).toBe(
      true,
    );
    const noSection = fixture({ missingSection: true });
    expect(
      await loadLessonWorkbook(noSection.db, 'unrelated-course', 'lesson', 'learner'),
    ).toBeNull();
  });
  it('loads every chapter in stable order and keeps each answer with its own section', async () => {
    const f = fixture();
    const first = { ...f.records.digital_workbook_sections, id: 'first', section_number: 1 };
    const later = { ...first, id: 'later', section_number: 2 };
    f.records.digital_workbook_sections = [later, first];
    f.records.digital_workbook_responses = [
      { ...f.records.digital_workbook_responses, section_id: 'later', version: 8 },
      { ...f.records.digital_workbook_responses, section_id: 'first', version: 3 },
    ];
    const loaded = await loadLessonWorkbook(f.db, 'generic-course', 'lesson', 'learner');
    expect(loaded).toMatchObject({
      section: { id: 'first' },
      response: { version: 3 },
      additionalChapters: [{ section: { id: 'later' }, response: { version: 8 } }],
    });
    expect(f.rpcCalls()).toBe(1);
  });
  it('returns to the linked book when two assigned programs share the same lesson', async () => {
    const f = fixture();
    f.records.courses = { program_id: 'other-program' };
    f.records.digital_workbooks = [
      f.records.digital_workbooks,
      { ...f.records.digital_workbooks, id: 'other-book', program_id: 'other-program' },
    ];
    f.records.digital_workbook_sections = [
      f.records.digital_workbook_sections,
      { ...f.records.digital_workbook_sections, id: 'alternate', workbook_id: 'other-book' },
    ];
    const loaded = await loadLessonWorkbook(f.db, 'generic-course', 'lesson', 'learner', false, 'section');
    expect(loaded?.workbook.id).toBe('workbook');
    expect(loaded?.section.id).toBe('section');
    expect(loaded?.additionalChapters).toEqual([]);
    expect(f.rpcCalls()).toBe(1);
  });
  it('rejects ambiguous books instead of selecting one in database order', async () => {
    const f = fixture();
    f.records.courses = { program_id: 'program' };
    f.records.digital_workbooks = [
      f.records.digital_workbooks,
      { ...f.records.digital_workbooks, id: 'other-workbook' },
    ];
    await expect(loadLessonWorkbook(f.db, 'generic-course', 'lesson', 'learner')).rejects.toThrow(
      'Matching workbook could not be determined.',
    );
    expect(f.rpcCalls()).toBe(0);
  });
  it('renders the real generated cumulative assessment without a workbook and admits its workbook completion gate', async () => {
    const writes: Array<Record<string, any>> = [];
    const sourceLesson = {
      id: 'authored-lesson', order_index: 24, lesson_type: 'lesson',
      content_json: { experience: { knowledgeChecks: Array.from({ length: 5 }, (_, index) => ({
        id: `question-${index}`, question: `Authored safety decision ${index}?`,
        options: ['Escalate safely', 'Proceed without authorization'], correct: 0,
      })) } },
    };
    const generatorDb: any = {
      from(table: string) {
        const query: any = {
          select: () => query, eq: () => query, order: () => query,
          then: (resolve: any) => resolve({ data: table === 'course_modules' ? [{ id: 'module' }] : [sourceLesson], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          upsert: async (row: Record<string, any>) => { writes.push(row); return { error: null }; },
        };
        return query;
      },
    };
    expect(await ensureCourseAssessmentLesson(generatorDb, {
      courseId: MANUFACTURING_COURSE_ID, courseTitle: 'Manufacturing',
    })).toMatchObject({ created: true, questionCount: 5 });
    expect(writes).toHaveLength(1);
    expect(isGeneratedCourseAssessmentLesson(writes[0])).toBe(true);
    const f = fixture({ missingSection: true });
    f.records.course_lessons = writes[0];
    expect(await loadLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'assessment', 'learner')).toBeNull();
    expect(await loadLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'assessment', undefined, true)).toBeNull();
    expect(await hasRequiredLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'assessment', 'learner')).toBe(true);
    expect(f.calls.every((call) => call.table === 'course_lessons')).toBe(true);
    for (const call of f.calls) {
      expect(call.filters).toContainEqual(['id', 'assessment']);
      expect(call.filters).toContainEqual(['course_id', MANUFACTURING_COURSE_ID]);
    }
    expect(f.rpcCalls()).toBe(0);
  });
  it.each([
    { slug: 'authored-exam', lesson_type: 'exam', is_required: true },
    { slug: 'course-assessment', lesson_type: 'lesson', is_required: true },
    { slug: 'course-assessment', lesson_type: 'exam', is_required: false },
  ])('does not exempt authored lessons or noncanonical assessment identity: %j', async (lesson) => {
    const f = fixture({ missingSection: true });
    f.records.course_lessons = lesson;
    await expect(loadLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner')).rejects.toThrow('Matching workbook chapter');
    await expect(hasRequiredLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'lesson', 'learner')).rejects.toThrow('Matching workbook chapter');
  });
  it('fails closed on missing lesson identity rather than treating it as a generated assessment', async () => {
    const f = fixture({ missingSection: true });
    f.records.course_lessons = null;
    await expect(loadLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'missing', 'learner')).rejects.toThrow('Workbook lesson requirement');
    await expect(hasRequiredLessonWorkbook(f.db, MANUFACTURING_COURSE_ID, 'missing', 'learner')).rejects.toThrow('Workbook lesson requirement');
    expect(f.calls.every((call) => call.table === 'course_lessons')).toBe(true);
  });

});
