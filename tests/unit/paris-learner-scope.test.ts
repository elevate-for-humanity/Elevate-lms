import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (relativePath: string) => readFileSync(path.resolve(relativePath), 'utf8');

describe('PARIS learner scope', () => {
  it('labels the learner assistant instead of rendering an unexplained dot', () => {
    const button = source('components/paris/ParisFloatingButton.tsx');

    expect(button).toContain('Ask PARIS · Course help');
    expect(button).toContain('PARIS Learning Assistant');
    expect(button).toContain('sm:w-[min(480px,calc(100vw-3rem))]');
  });

  it('mounts learner PARIS once through the canonical platform shell', () => {
    const shell = source('components/platform/PlatformShell.tsx');
    const rootLayout = source('apps/lms/app/layout.tsx');
    const workspace = source('components/lms/LearnerWorkspaceLayout.tsx');
    const dashboard = source('apps/lms/app/lms/(app)/dashboard/page.tsx');

    expect(shell).toContain("role === 'student' || role === 'apprentice'");
    expect(shell).toContain('<ParisFloatingWrapper');
    expect(rootLayout).not.toContain('UniversalDashboardParis');
    expect(workspace).not.toContain('<ParisFloatingWrapper');
    expect(dashboard).not.toContain('<ParisFloatingWrapper');
  });

  it('mounts the floating PARIS experience only on the learner dashboard', () => {
    const home = source('apps/marketing/app/page.tsx');
    const contact = source('apps/marketing/app/contact/page.tsx');
    const enrollment = source('apps/lms/app/enrollment/page.tsx');
    const apprenticeHours = source('apps/lms/app/apprentice/hours/page.tsx');
    const apprenticeBoard = source('apps/lms/app/apprentice/state-board/page.tsx');

    for (const publicOrNonDashboardSurface of [
      home,
      contact,
      enrollment,
      apprenticeHours,
      apprenticeBoard,
    ]) {
      expect(publicOrNonDashboardSurface).not.toContain('ParisFloating');
    }
  });

  it('derives learner context from the authenticated enrollment and protects graded work', () => {
    const route = source('apps/lms/app/api/ai-chat/route.ts');

    const workspace = source('lib/paris/conversation-subject.ts');
    expect(workspace).toContain('resolvePortalPreviewSubject(previewDb, actorId)');
    expect(workspace).toContain('loadTrustedLearnerCourse(courseDb, subjectId)');
    const context = source('lib/paris/trusted-learner-course.ts');
    expect(context).toContain('resolveLatestEnrollment');
    expect(context).toContain('loadLessonAvailability');
    expect(route).toContain('Never complete a graded assignment');
    expect(route).toContain('Authenticated learner course context is unavailable.');
  });
});

it('uses the Workforce dashboard role list for Workforce chat without changing case-management permissions', async () => {
  const { PORTAL_MAP } = await import('@/lib/routing/portal-map');
  const { WORKFORCE_ACCESS_ROLES } = await import('@/lib/workforce/records');
  const { WORKFORCE_ROLES } = await import('@/lib/rbac/role-matrix');
  expect(PORTAL_MAP.workforce.accessRoles).toBe(WORKFORCE_ACCESS_ROLES);
  expect(WORKFORCE_ACCESS_ROLES).toContain('org_admin');
  expect(WORKFORCE_ROLES).not.toContain('org_admin');
});
