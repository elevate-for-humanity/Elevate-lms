// @vitest-environment node
import { workbookLessonHref } from '@/lib/lms/workbook-lesson-links';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Behavior: a signed course preview is a staff member's read-only window.
// The workbook page must serve it through the read-only access path —
// admin reader, no learner edit check, no saved answers — instead of
// the learner's access path, whose RLS list can deny the preview and
// whose edit check (enrollment/purchase on the viewer's own account)
// decides editability. The learner's own path must stay unchanged.
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  sessionFrom: vi.fn(),
  sessionRpc: vi.fn(),
  adminFrom: vi.fn(),
  adminRpc: vi.fn(),
  previewSubject: vi.fn(),
  previewPrograms: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.sessionFrom,
    rpc: mocks.sessionRpc,
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({ from: mocks.adminFrom, rpc: mocks.adminRpc }),
}));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: mocks.previewSubject,
}));
vi.mock('@/lib/lms/workbook-staff-preview', () => ({
  staffCoursePreviewProgramIds: mocks.previewPrograms,
}));
vi.mock('@/lib/legal/instructorCurriculumLicense', () => ({
  getInstructorCurriculumLicenseStatus: async () => ({ authorized: false }),
}));

const WORKBOOK = {
  id: 'book-1',
  slug: 'bookkeeping-guided-practice',
  title: 'Bookkeeping Workbook',
  program_id: 'program-1',
  cover_image: '',
  pdf_storage_path: null,
};
const SECTION = {
  id: 'section-1',
  workbook_id: 'book-1',
  section_number: 1,
  title: 'Chapter 1',
  unit: 'Unit 1',
  pdf_page: 1,
  prompts: ['Explain the accounting equation.'],
  lesson_id: null,
};
const RESPONSE = {
  section_id: 'section-1',
  answers: { notes: 'My answer' },
  reviewed: false,
  version: 1,
  updated_at: '2026-12-08T00:00:00Z',
};

function chain(result: unknown) {
  const c: Record<string, unknown> = {
    select: () => c,
    eq: () => c,
    in: () => c,
    or: () => c,
    is: () => c,
    order: () => c,
    maybeSingle: async () => result,
    then: (resolve: (value: unknown) => void) => resolve(result),
  };
  return c;
}

function table(chains: Record<string, unknown>) {
  return (name: string) => {
    if (!(name in chains)) throw new Error(`Unexpected table: ${name}`);
    return chains[name];
  };
}

async function loadLoader() {
  vi.resetModules();
  return import('@/lib/lms/digital-workbooks');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.previewSubject.mockResolvedValue({ userId: 'user-1', previewing: false });
  mocks.previewPrograms.mockResolvedValue([]);
  mocks.sessionRpc.mockResolvedValue({ data: true, error: null });
  mocks.adminRpc.mockResolvedValue({ data: true, error: null });
});

describe('loadMyDigitalWorkbook staff course preview', () => {
  it('serves a signed staff preview through the read-only checks, never the edit check', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'staff-1', email: 'staff@example.invalid' } },
      error: null,
    });
    mocks.previewSubject.mockResolvedValue({ userId: 'staff-1', previewing: false });
    mocks.previewPrograms.mockResolvedValue(['program-1']);
    // The staff member's own RLS list cannot see the workbook (the
    // denial this fix removes); the preview merge supplies it.
    mocks.sessionFrom.mockImplementation(
      table({ digital_workbooks: chain({ data: [], error: null }) }),
    );
    mocks.adminFrom.mockImplementation(
      table({
        digital_workbooks: chain({ data: [WORKBOOK], error: null }),
        digital_workbook_sections: chain({ data: [SECTION], error: null }),
        digital_workbook_responses: chain({ data: [RESPONSE], error: null }),
      }),
    );

    const { loadMyDigitalWorkbook } = await loadLoader();
    const result = await loadMyDigitalWorkbook('bookkeeping-guided-practice');

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('expected ready');
    expect(result.readOnly).toBe(true);
    // No learner subject exists in a course preview: no answers surface.
    expect(result.responses).toEqual([]);
    // The learner edit check is never consulted for a preview.
    expect(mocks.sessionRpc).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it.each([true, false, null])('limits paced lesson lookup to route keys and publication status (%s)', async (published) => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'learner-1' } }, error: null });
    mocks.previewSubject.mockResolvedValue({ userId: 'learner-1', previewing: false });
    mocks.sessionFrom.mockImplementation(table({
      digital_workbooks: chain({ data: [WORKBOOK], error: null }),
      digital_workbook_sections: chain({ data: [{ ...SECTION, lesson_id: 'paced' }], error: null }),
      digital_workbook_responses: chain({ data: [RESPONSE], error: null }),
    }));
    const ids = vi.fn().mockResolvedValue({ data: [{ id: 'paced', course_id: 'course', is_published: published }], error: null });
    const select = vi.fn().mockReturnValue({ in: ids });
    mocks.adminFrom.mockImplementation(table({ course_lessons: { select } }));
    const { loadMyDigitalWorkbook } = await loadLoader();
    const result = await loadMyDigitalWorkbook('bookkeeping-guided-practice');
    if (result.status !== 'ready') throw new Error('expected ready');
    expect(result.sections[0].course_id).toBe('course');
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith('id,course_id,is_published');
    expect(result.sections[0].lesson_published).toBe(published === true);
    expect(workbookLessonHref(result.sections[0], WORKBOOK.slug)).toBe(
      published === true ? '/lms/courses/course/lessons/paced' : null,
    );
    expect(ids).toHaveBeenCalledWith('id', ['paced']);
    expect(result.responses).toEqual([RESPONSE]);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it('keeps the learner path unchanged: edit check decides, saved answers load', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'learner-1', email: 'learner@example.invalid' } },
      error: null,
    });
    mocks.previewSubject.mockResolvedValue({ userId: 'learner-1', previewing: false });
    mocks.previewPrograms.mockResolvedValue([]);
    mocks.sessionFrom.mockImplementation(
      table({
        digital_workbooks: chain({ data: [WORKBOOK], error: null }),
        digital_workbook_sections: chain({ data: [SECTION], error: null }),
        digital_workbook_responses: chain({ data: [RESPONSE], error: null }),
      }),
    );
    mocks.adminFrom.mockImplementation(table({}));

    const { loadMyDigitalWorkbook } = await loadLoader();
    const result = await loadMyDigitalWorkbook('bookkeeping-guided-practice');

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('expected ready');
    expect(mocks.sessionRpc).toHaveBeenCalledWith('can_edit_digital_workbook', {
      p_workbook_id: 'book-1',
    });
    expect(result.readOnly).toBe(false);
    expect(result.responses).toEqual([RESPONSE]);
  });
});
