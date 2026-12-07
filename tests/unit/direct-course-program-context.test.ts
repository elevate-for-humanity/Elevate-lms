import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, writes: 0 }));
const resolvePublishedCourse = vi.hoisted(() => vi.fn());
vi.mock('@/lib/course-builder/program-resolver', () => ({ resolveCourseIdFromDb: resolvePublishedCourse }));
const db = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: 'teacher' } } }) },
  from: (table: string) => {
    const builder: any = {};
    for (const method of ['select', 'eq', 'in', 'or', 'order', 'limit', 'contains', 'is']) builder[method] = () => builder;
    builder.then = (resolve: any) => Promise.resolve({ data: state.tables[table] ?? [], error: null }).then(resolve);
    builder.insert = () => { state.writes++; return builder; };
    return builder;
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => db }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => db }));
vi.mock('@/lib/admin/portal-preview', () => ({ resolvePortalPreviewSubject: async () => ({ userId: 'teacher', previewing: false }) }));
vi.mock('@/lib/program-holder/syllabus-course', () => ({ syncHolderSecondaryAssignments: async () => {} }));
import { getUserEnrollments } from '@/lib/enrollments/getUserEnrollments';
beforeEach(() => {
  state.writes = 0;
  resolvePublishedCourse.mockReset().mockResolvedValue('course');
  state.tables = {
    course_enrollments: [{ id: 'enrollment', student_id: 'teacher', course_id: 'course', status: 'active', progress: '0' }],
    courses: [{ id: 'course', title: 'EPA 608', program_id: 'program' }],
    programs: [{ id: 'program', title: 'HVAC Technician', slug: 'hvac-technician' }],
  };
});
it('retains HVAC guidance context for a course-only learner without creating a program enrollment', async () => {
  const result = await getUserEnrollments('teacher');
  expect(result.error).toBeNull();
  expect(result.enrollments).toHaveLength(1);
  expect(result.enrollments[0]).toMatchObject({ source_table: 'course_enrollments', course_id: 'course', program_id: 'program', program_slug: 'hvac-technician', continue_url: '/lms/courses/course' });
  expect(state.writes).toBe(0);
});
it('keeps unassociated courses unassociated', async () => {
  state.tables.courses[0].program_id = null;
  const result = await getUserEnrollments('teacher');
  expect(result.enrollments[0].program_slug).toBeNull();
  expect(result.enrollments[0].program_id).toBeNull();
});

function programEnrollment(overrides: Record<string, unknown> = {}) {
  return { id: 'program-enrollment', user_id: 'teacher', program_id: 'program', course_id: null,
    status: 'active', revoked_at: null, progress_percent: 18, ...overrides };
}

it('opens the published course assigned through the active program without changing the enrollment', async () => {
  state.tables.program_enrollments = [programEnrollment()];
  state.tables.course_enrollments = [];
  const result = await getUserEnrollments('teacher');
  expect(resolvePublishedCourse).toHaveBeenCalledWith(db, 'hvac-technician', 'learner', 'program');
  expect(result.enrollments).toHaveLength(1);
  expect(result.enrollments[0]).toMatchObject({ enrollment_id: 'program-enrollment',
    source_table: 'program_enrollments', course_title: 'EPA 608', progress: 18, continue_url: '/lms/courses/course' });
  expect(state.writes).toBe(0);
});

it.each([0, 56])('preserves matching direct course progress of %i on the program card', async progress => {
  state.tables.program_enrollments = [programEnrollment()];
  state.tables.course_enrollments[0].progress = progress;
  const result = await getUserEnrollments('teacher');
  expect(result.enrollments).toHaveLength(1);
  expect(result.enrollments[0]).toMatchObject({ enrollment_id: 'program-enrollment', course_id: 'course', progress });
});

it.each([{ status: 'pending' }, { status: null }, { revoked_at: '2026-01-01' }])(
  'retains the status destination for an ineligible program enrollment %o', async overrides => {
    state.tables.program_enrollments = [programEnrollment(overrides)];
    state.tables.course_enrollments = [];
    const result = await getUserEnrollments('teacher');
    expect(resolvePublishedCourse).not.toHaveBeenCalled();
    expect(result.enrollments[0]).toMatchObject({ course_id: null, continue_url: '/lms/dashboard' });
  },
);

it('preserves partner delivery and explicit course assignments', async () => {
  state.tables.programs[0].delivery_mode = 'partner';
  state.tables.program_enrollments = [programEnrollment(), programEnrollment({ id: 'explicit', course_id: 'course' })];
  state.tables.course_enrollments = [];
  const partner = await getUserEnrollments('teacher');
  expect(partner.enrollments[0].continue_url).toBe('/partner-learning/program-enrollment');
  state.tables.programs[0].delivery_mode = 'internal';
  state.tables.program_enrollments.shift();
  const direct = await getUserEnrollments('teacher');
  expect(direct.enrollments[0]).toMatchObject({ enrollment_id: 'explicit', continue_url: '/lms/courses/course' });
  expect(resolvePublishedCourse).not.toHaveBeenCalled();
});

it('keeps separate program identities, resolves each program once and ignores revoked direct progress', async () => {
  state.tables.program_enrollments = [programEnrollment(), programEnrollment({ id: 'second' })];
  Object.assign(state.tables.course_enrollments[0], { revoked_at: '2026-01-01', progress: 99 });
  const result = await getUserEnrollments('teacher');
  expect(resolvePublishedCourse).toHaveBeenCalledTimes(1);
  expect(result.enrollments.map(e => [e.enrollment_id, e.progress])).toEqual([['program-enrollment', 18], ['second', 18]]);
});

it('retains the program status link if no eligible course is published', async () => {
  state.tables.program_enrollments = [programEnrollment()];
  state.tables.course_enrollments = [];
  resolvePublishedCourse.mockResolvedValue(null);
  const result = await getUserEnrollments('teacher');
  expect(result.enrollments[0]).toMatchObject({ course_id: null, continue_url: '/lms/dashboard' });
});
