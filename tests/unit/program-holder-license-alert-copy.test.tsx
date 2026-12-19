// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';

// The program-holder layout shows a curriculum-license alert to holders who
// are eligible to sign but have no active license yet. Elizabeth Greene
// directed (Dec 14, 2026) that the alert say, in her words, that signing the
// agreement is what unlocks the course and the workbook. These tests pin
// that copy and the show/hide behavior: visible for an unsigned eligible
// holder, gone once a license exists.

const state = vi.hoisted(() => ({
  license: { authorized: false, reason: 'unsigned' } as { authorized: boolean; reason: string },
}));

function holderDb() {
  return {
    from(table: string) {
      const query: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'order', 'limit']) query[method] = () => query;
      query.maybeSingle = async () => ({
        data: table === 'program_holders' ? { features: null } : { id: 'ack-1' },
        error: null,
      });
      return query;
    },
  };
}

vi.mock('@/lib/auth/require-program-holder', () => ({
  requireProgramHolder: async () => ({
    mode: 'holder',
    holderId: 'holder-1',
    profile: {
      id: 'user-1',
      email: 'holder@example.com',
      full_name: 'Test Holder',
      role: 'program_holder',
      avatar_url: null,
    },
    user: { email: 'holder@example.com' },
    db: holderDb(),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({}) }));
vi.mock('@/lib/legal/instructorCurriculumLicense', () => ({
  canSignInstructorCurriculumLicense: async () => true,
  getInstructorCurriculumLicenseStatus: async () => state.license,
}));
vi.mock('@/lib/legal/instructorCurriculumAgreementPublication', () => ({
  getApprovedInstructorCurriculumAgreement: async () => ({
    version: '2.0',
    hash: 'test-hash',
    text: 'Synthetic approved fixture',
    approvalReference: 'test-only',
    approvedAt: '2026-12-03T12:00:00Z',
  }),
}));
vi.mock('@/lib/program-holder/recruiting-access', () => ({
  hasRecruitingAssignment: () => false,
}));
vi.mock('@/components/platform/PlatformShell', () => ({
  PlatformShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import ProgramHolderPortalLayout from '@/apps/lms/app/program-holder/layout';

const NEW_HEADING = 'Sign your curriculum agreement to unlock your course and workbook';
const NEW_BODY =
  'To access the course and the workbook, you need to sign this agreement. Once you sign, your course and workbook access opens automatically.';
const OLD_HEADING = 'Action required: sign your curriculum agreement';

async function renderLayout() {
  const element = await ProgramHolderPortalLayout({ children: <p>portal child</p> });
  return renderToStaticMarkup(element as React.ReactElement);
}

describe('program-holder curriculum-license alert copy', () => {
  beforeEach(() => {
    state.license = { authorized: false, reason: 'unsigned' };
  });

  it('shows the directed unlock copy and signing link to an unsigned eligible holder', async () => {
    const html = await renderLayout();
    expect(html).toContain(NEW_HEADING);
    expect(html).toContain(NEW_BODY);
    expect(html).toContain('href="/program-holder/curriculum-license"');
    expect(html).not.toContain(OLD_HEADING);
  });

  it('does not render once the holder has an active license', async () => {
    state.license = { authorized: true, reason: 'ok' };
    const html = await renderLayout();
    expect(html).not.toContain(NEW_HEADING);
    expect(html).not.toContain(NEW_BODY);
    expect(html).not.toContain('href="/program-holder/curriculum-license"');
    expect(html).toContain('portal child');
  });
});
