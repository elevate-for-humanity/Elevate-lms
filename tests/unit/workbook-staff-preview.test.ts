// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const cookieJar = vi.hoisted(() => ({ values: new Map<string, string>() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieJar.values.has(name) ? { name, value: cookieJar.values.get(name)! } : undefined,
    getAll: () =>
      [...cookieJar.values.entries()].map(([name, value]) => ({ name, value })),
  }),
}));

const portal = vi.hoisted(() => ({
  resolvePortalPreviewSubject: vi.fn(async () => ({ userId: 'staff-1', previewing: false })),
}));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: portal.resolvePortalPreviewSubject,
}));

import {
  isWorkbookStaffPreview,
  staffCoursePreviewProgramIds,
} from '@/lib/lms/workbook-staff-preview';
import { COURSE_PREVIEW_COOKIE } from '@/lib/admin/course-preview-cookie';
import { createPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';

const STAFF = 'staff-1';
const COURSE = 'course-1';
const PROGRAM = 'program-1';

function fakeAdmin(rows: Record<string, unknown>) {
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
    };
    return chain;
  });
  return { from } as never;
}

const staffRows = {
  profiles: { role: 'admin', is_active: true, suspended: false },
  courses: { program_id: PROGRAM },
  digital_workbooks: { program_id: PROGRAM },
};

beforeAll(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-signing-secret';
});

beforeEach(() => {
  cookieJar.values.clear();
  portal.resolvePortalPreviewSubject.mockResolvedValue({ userId: STAFF, previewing: false });
});

describe('staffCoursePreviewProgramIds', () => {
  it('returns the previewed course program for a signed staff handoff', async () => {
    cookieJar.values.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff(STAFF, COURSE));
    await expect(staffCoursePreviewProgramIds(fakeAdmin(staffRows), STAFF)).resolves.toEqual([
      PROGRAM,
    ]);
  });

  it('returns nothing without a preview cookie', async () => {
    await expect(staffCoursePreviewProgramIds(fakeAdmin(staffRows), STAFF)).resolves.toEqual([]);
  });

  it('returns nothing when the handoff belongs to a different actor', async () => {
    cookieJar.values.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff('staff-2', COURSE));
    await expect(staffCoursePreviewProgramIds(fakeAdmin(staffRows), STAFF)).resolves.toEqual([]);
  });

  it('returns nothing when the actor is not staff', async () => {
    cookieJar.values.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff(STAFF, COURSE));
    const rows = { ...staffRows, profiles: { role: 'student', is_active: true, suspended: false } };
    await expect(staffCoursePreviewProgramIds(fakeAdmin(rows), STAFF)).resolves.toEqual([]);
  });

  it('returns nothing when the staff actor is suspended', async () => {
    cookieJar.values.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff(STAFF, COURSE));
    const rows = { ...staffRows, profiles: { role: 'staff', is_active: true, suspended: true } };
    await expect(staffCoursePreviewProgramIds(fakeAdmin(rows), STAFF)).resolves.toEqual([]);
  });
});

describe('isWorkbookStaffPreview', () => {
  it('is true while a portal preview of a learner is active', async () => {
    portal.resolvePortalPreviewSubject.mockResolvedValue({ userId: 'learner-9', previewing: true });
    await expect(isWorkbookStaffPreview(fakeAdmin(staffRows), STAFF, 'book-1')).resolves.toBe(true);
  });

  it('is true when a signed course preview covers the workbook program', async () => {
    cookieJar.values.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff(STAFF, COURSE));
    await expect(isWorkbookStaffPreview(fakeAdmin(staffRows), STAFF, 'book-1')).resolves.toBe(true);
  });

  it('is false when the course preview covers a different program', async () => {
    cookieJar.values.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff(STAFF, COURSE));
    const rows = { ...staffRows, digital_workbooks: { program_id: 'program-other' } };
    await expect(isWorkbookStaffPreview(fakeAdmin(rows), STAFF, 'book-1')).resolves.toBe(false);
  });

  it('is false with no preview context at all', async () => {
    await expect(isWorkbookStaffPreview(fakeAdmin(staffRows), STAFF, 'book-1')).resolves.toBe(false);
  });
});
