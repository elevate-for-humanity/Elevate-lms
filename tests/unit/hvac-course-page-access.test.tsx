import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import HvacClassroomPage from '@/apps/lms/app/programs/hvac-technician/teach/page';
import WorkbookPage from '@/apps/lms/app/workbooks/[slug]/page';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import { siteUrls } from '@/lib/utils/site-urls';
import HvacCoursePage from '@/apps/lms/app/programs/hvac-technician/course/page';
import { INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES } from '@/lib/legal/instructorCurriculumLicense';
import { requireHvacTeachingAccess } from '@/lib/lms/hvac-teaching-presentation';

const state = vi.hoisted(() => ({
  courseId: 'published-course',
  direct: null as {
    id: string;
    student_id: string;
    course_id: string;
    status: string;
    revoked_at: string | null;
  } | null,
  profile: null as { id: string; role: string; is_active: boolean } | null,
  versionRow: null as Record<string, unknown> | null,
  acceptance: null as Record<string, unknown> | null,
  license: null as Record<string, unknown> | null,
  assignment: null as Record<string, unknown> | null,
  signedIn: true,
  rpc: vi.fn(),
  from: vi.fn(),
  learnerFrom: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => state.signedIn ? { id: 'learner' } : null }));
vi.mock('@/components/lms/HvacClassroomPlayer', () => ({ default: () => <div>Classroom videos</div> }));
vi.mock('@/components/lms/HvacPracticalWork', () => ({ HvacPracticalReviews: () => <div>Private approvals</div> }));
vi.mock('@/components/lms/HvacSimulationReview', () => ({ default: () => <div>Private simulations</div> }));
vi.mock('@/lib/lms/digital-workbooks', () => ({ loadMyDigitalWorkbook: async () => ({status:'not-found'}) }));
vi.mock('@/components/lms/DigitalWorkbook', () => ({ default: () => null }));
vi.mock('@/components/ui/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/documents', () => ({
  DocumentPage: ({children}: {children: ReactNode}) => <main>{children}</main>,
  DocumentSection: ({children}: {children: ReactNode}) => <section>{children}</section>,
  DocumentSignatureBlock: ({nextUrl,agreementVersion}: {nextUrl: string; agreementVersion: string}) =>
    <button data-next={nextUrl}>Review version {agreementVersion}</button>,
}));
vi.mock('@/lib/courses/resolvers', () => ({
  findPublishedHvacCourseId: async () => state.courseId,
}));
vi.mock('@/lib/enrollment/resolve-course-enrollment', () => ({
  resolveCourseEnrollment: async () => null,
}));
vi.mock('@/lib/learner/course-activity', () => ({ loadCourseActivity: async () => [] }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: state.from, rpc: state.rpc }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: state.learnerFrom,
    auth: { getUser: async () => ({data:{user:state.signedIn ? {id:'learner'} : null}}) },
  }),
}));
vi.mock('@/apps/lms/app/programs/hvac-technician/course/CanonicalHvacCourseHome', () => ({
  default: () => null,
}));

beforeEach(() => {
  state.signedIn = true;
  state.rpc.mockReset().mockResolvedValue({data:false,error:null});
  state.courseId = 'published-course';
  state.direct = {
    id: 'entitlement',
    student_id: 'learner',
    course_id: 'published-course',
    status: 'active',
    revoked_at: null,
  };
  state.profile = null;
  state.versionRow = null;
  state.acceptance = null;
  state.license = null;
  state.assignment = null;
  const makeQuery = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    const query = {
      select: () => query,
      eq: (key: string, expected: unknown) => {
        filters.push((row) => row[key] === expected);
        return query;
      },
      in: (key: string, expected: unknown[]) => {
        filters.push((row) => expected.includes(row[key]));
        return query;
      },
      is: (key: string, expected: unknown) => query.eq(key, expected),
      like: () => query,
      limit: () => query,
      order: () => query,
      maybeSingle: async () => {
        if (table === 'courses') {
          return { data: { id: state.courseId, title: 'HVAC Technician' }, error: null };
        }
        const fixtures: Record<string, unknown> = {
          profiles: state.profile,
          agreement_versions: state.versionRow,
          license_agreement_acceptances: state.acceptance,
          instructor_curriculum_licenses: state.license,
          instructor_assignments: state.assignment,
        };
        if (table in fixtures) {
          const row = fixtures[table] as Record<string, unknown> | null;
          return {
            data: row && filters.every((filter) => filter(row)) ? row : null,
            error: null,
          };
        }
        return {
          data:
            state.direct && filters.every((filter) => filter(state.direct!))
              ? state.direct
              : null,
          error: null,
        };
      },
      then: (resolve: (result: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return query;
  };
  state.from.mockClear().mockImplementation(makeQuery);
  state.learnerFrom.mockClear().mockImplementation(makeQuery);
});

it('opens the published HVAC course for a buyer with only an active individual enrollment', async () => {
  const course = await HvacCoursePage();
  expect(course.props.courseId).toBe('published-course');
  expect(state.from).toHaveBeenCalledWith('course_modules');
});

it('reads new simulation evidence through the authenticated client so owner and MFA policies still apply', async () => {
  state.courseId = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
  state.direct!.course_id = state.courseId;
  await HvacCoursePage();
  expect(state.learnerFrom).toHaveBeenCalledWith('interaction_progress');
  expect(state.from).not.toHaveBeenCalledWith('interaction_progress');
});

it.each(['revoked', 'different learner', 'different course'])(
  'denies a %s entitlement before reading HVAC course content',
  async (invalid) => {
    if (invalid === 'revoked') state.direct!.revoked_at = '2026-11-20T00:00:00Z';
    if (invalid === 'different learner') state.direct!.student_id = 'other-learner';
    if (invalid === 'different course') state.direct!.course_id = 'other-course';
    await expect(HvacCoursePage()).rejects.toThrow('NOT_FOUND');
    expect(state.from).not.toHaveBeenCalledWith('course_modules');
    expect(state.from).not.toHaveBeenCalledWith('course_lessons');
  },
);

describe('instructor license gate on the HVAC course page', () => {
  function seedLicensedInstructor() {
    state.direct = null;
    state.profile = { id: 'learner', role: 'instructor', is_active: true };
    state.versionRow = {
      agreement_type: 'instructor_curriculum_ip',
      version: '2.0',
      current_version: '2.0',
      is_current: true,
      document_hash: INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES['2.0'],
      created_at: '2026-11-25T00:00:00Z',
    };
    state.acceptance = {
      id: 'acc-1',
      user_id: 'learner',
      agreement_type: 'instructor_curriculum_ip',
      document_version: '2.0',
    };
    state.license = {
      id: 'lic-1',
      user_id: 'learner',
      agreement_type: 'instructor_curriculum_ip',
      agreement_version: '2.0',
      revoked_at: null, agreement_hash: INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES['2.0'], acceptance_id: 'acc-1',
      status: 'active',
      license_reference: 'ELV-INST-TEST1234',
      scope: { course_ids: ['published-course'], program_ids: [] },
      created_at: '2026-11-25T00:00:00Z',
    };
    state.assignment = {
      id: 'assign-1',
      instructor_id: 'learner',
      course_id: 'published-course',
      active: true,
    };
  }

  it('opens HVAC for a licensed program holder with an active teaching assignment and no learner enrollment', async () => {
    seedLicensedInstructor();
    state.profile!.role = 'program_holder';
    state.courseId = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
    state.assignment!.course_id = state.courseId;
    await expect(HvacCoursePage()).rejects.toThrow('REDIRECT:/programs/hvac-technician/teach');
    await expect(requireHvacTeachingAccess()).resolves.toMatchObject({
      status: 'authorized', courseId: state.courseId, userId: 'learner',
    });
    expect(state.from).not.toHaveBeenCalledWith('course_modules');
    expect(state.from).not.toHaveBeenCalledWith('course_lessons');
    expect(state.from).not.toHaveBeenCalledWith('lesson_progress');
    state.assignment!.active = false;
    const denied = await HvacCoursePage();
    expect(denied.props.reason).toBe('not_instructor');
    await expect(requireHvacTeachingAccess()).resolves.toEqual({ status: 'denied' });
  });

  it('opens the course for a licensed, assigned instructor with no learner enrollment', async () => {
    seedLicensedInstructor();
    await expect(HvacCoursePage()).rejects.toThrow('REDIRECT:/programs/hvac-technician/teach');
    await expect(requireHvacTeachingAccess()).resolves.toMatchObject({
      status: 'authorized', courseId: 'published-course', userId: 'learner',
    });
    expect(state.from).not.toHaveBeenCalledWith('course_modules');
    expect(state.from).not.toHaveBeenCalledWith('course_lessons');
    expect(state.from).not.toHaveBeenCalledWith('lesson_progress');
    state.assignment!.active = false;
    await expect(requireHvacTeachingAccess()).resolves.toEqual({ status: 'denied' });
  });

  it('shows the license panel, not course content, to an unsigned instructor', async () => {
    seedLicensedInstructor();
    state.acceptance = null;
    state.license = null;
    const panel = await HvacCoursePage();
    expect(panel.props.reason).toBe('unsigned');
    expect(panel.props.version).toBe('2.0');
    expect(state.from).not.toHaveBeenCalledWith('course_modules');
    expect(state.from).not.toHaveBeenCalledWith('course_lessons');
  });

  it('shows the license panel to a licensed instructor whose license was revoked', async () => {
    seedLicensedInstructor();
    (state.license as Record<string, unknown>).status = 'revoked';
    const panel = await HvacCoursePage();
    expect(panel.props.reason).toBe('revoked');
    expect(state.from).not.toHaveBeenCalledWith('course_modules');
  });

  it('does not let the old general services agreement open the course for an instructor', async () => {
    seedLicensedInstructor();
    state.acceptance = {
      id: 'acc-old',
      user_id: 'learner',
      agreement_type: 'instructor_services',
      document_version: '2.0',
    };
    const panel = await HvacCoursePage();
    expect(panel.props.reason).toBe('unsigned');
    expect(state.from).not.toHaveBeenCalledWith('course_modules');
  });

  const open = (view?: string) => HvacClassroomPage({searchParams:Promise.resolve({view})});
  const book = (slug=HVAC_WORKBOOK_SLUG as string) => WorkbookPage({params:Promise.resolve({slug})});
  const path = '/programs/hvac-technician/teach';
  const sign = path + '?view=agreement';

  it('preserves only named classroom views across sign-in', async () => {
    state.signedIn = false;
    for (const view of ['agreement','reviews']) {
      await expect(open(view)).rejects.toThrow('REDIRECT:/login?next=' + encodeURIComponent(path+'?view='+view));
    }
    await expect(open('https://example.invalid')).rejects.toThrow('REDIRECT:/login?next=' + path);
    expect(state.from).not.toHaveBeenCalled();
  });

  it.each(['instructor','program_holder'])('connects the assigned %s to signing, the materials, and only the permitted reviews', async role => {
    seedLicensedInstructor();
    state.profile!.role = role;
    state.courseId = HVAC_COURSE_ID;
    state.assignment!.course_id = HVAC_COURSE_ID;
    const license=state.license, acceptance=state.acceptance;
    state.license=null;
    state.acceptance=null;
    const panel = renderToStaticMarkup(await open('reviews'));
    expect(panel).toContain('href="' + sign + '"');
    expect(panel).not.toMatch(/Private approvals|Private simulations|Classroom videos|Open the full HVAC workbook/);
    expect(renderToStaticMarkup(await HvacCoursePage())).toContain('href="' + sign + '"');
    await expect(book()).rejects.toThrow('REDIRECT:'+sign);
    await expect(book('unrelated')).rejects.toThrow('NOT_FOUND');
    const agreement=renderToStaticMarkup(await open('agreement'));
    expect(agreement).toContain('Review version 2.0');
    expect(agreement).toContain('data-next="'+siteUrls.lms+path+'"');
    expect(state.from).not.toHaveBeenCalledWith('course_lessons');
    expect(state.rpc).not.toHaveBeenCalled();
    state.license=license;
    state.acceptance=acceptance;
    const page = renderToStaticMarkup(await open());
    expect(page).toContain('href="/lms/courses/' + HVAC_COURSE_ID + '"');
    expect(page).toContain('href="/workbooks/' + HVAC_WORKBOOK_SLUG + '"');
    expect(page).toContain('href="' + path + '?view=reviews"');
    expect(page).not.toMatch(/Private approvals|Private simulations|Review version/);
    const reviews=renderToStaticMarkup(await open('reviews'));
    expect(reviews).toContain('Private simulations');
    expect(reviews).not.toContain('Private approvals');
    state.rpc.mockResolvedValue({ data:true,error:null });
    expect(renderToStaticMarkup(await open('reviews'))).toContain('Private approvals');
    expect(state.rpc).toHaveBeenCalledWith('hvac_workbook_attempts',{p_actor:'learner',p_action:'can_review',p_data:{}});
  });

  it('never invites signing from another assignment, bad publication or invalid license receipt', async () => {
    seedLicensedInstructor();
    state.courseId = HVAC_COURSE_ID;
    const acceptance=state.acceptance;
    state.acceptance=null;
    const closed=async () => {
      await expect(book()).rejects.toThrow('NOT_FOUND');
      expect(renderToStaticMarkup(await open('agreement'))).not.toMatch(/Review version|view=agreement|Classroom videos/);
      expect(state.from).not.toHaveBeenCalledWith('course_lessons');
      expect(state.rpc).not.toHaveBeenCalled();
    };
    await closed();
    state.assignment!.course_id = HVAC_COURSE_ID;
    state.versionRow!.document_hash='invalid';
    await closed();
    state.versionRow!.document_hash=INSTRUCTOR_CURRICULUM_IP_VERSION_HASHES['2.0'];
    state.acceptance=acceptance;
    state.license!.acceptance_id='wrong-receipt';
    await closed();
    state.acceptance=null;
    state.profile!.is_active=false;
    await closed();
  });
});
