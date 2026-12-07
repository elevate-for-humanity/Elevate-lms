import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

// require-program-holder's server dependencies are stubbed so the pure
// preview-verification logic can be tested without a database or an
// auth session (the module chain otherwise reaches @supabase/ssr).
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => {
    throw new Error('requireAdminClient must not be called by these tests');
  },
}));
vi.mock('@/lib/auth/portal-access', () => ({
  requirePortalAccess: async () => {
    throw new Error('requirePortalAccess must not be called by these tests');
  },
}));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ userId: '', previewing: false }),
}));
vi.mock('@/lib/program-holder/profile-photo', () => ({
  resolveProgramHolderPhoto: async () => null,
}));

import {
  applicationStatusLabel,
  assignmentStatusLabel,
  buildStatusLabel,
  documentTypeLabel,
  enrollmentStatusLabel,
  humanizeCode,
  mouVersionLabel,
  reviewStatusLabel,
} from '@/lib/program-holder/status-labels';
import { dedupeApplicantRows } from '@/lib/program-holder/applicant-assignment';
import { resolveVerifiedPreviewHolder } from '@/lib/auth/require-program-holder';
import { partitionJobsForHolder } from '@/lib/program-holder/career-feed';
import { isProductionRosterProfile } from '@/lib/program-holder/roster-eligibility';

describe('status labels (F5/F7 shared human-label mapping)', () => {
  it('labels known codes and never prints a raw code', () => {
    expect(documentTypeLabel('w9')).toBe('IRS Form W-9');
    expect(documentTypeLabel('epa_608')).toBe('EPA Section 608 certification');
    expect(applicationStatusLabel('pending_workone')).toBe('Pending WorkOne review');
    expect(applicationStatusLabel('pending_admin_review')).toBe('Pending Elevate review');
    expect(assignmentStatusLabel('approved_pending_mou')).toBe('Approved — MOU pending');
    expect(buildStatusLabel('generating')).toBe('Building');
    expect(reviewStatusLabel('changes_requested')).toBe('Changes requested');
  });

  it('humanizes unknown codes instead of leaking snake_case', () => {
    expect(applicationStatusLabel('checkout_pending')).toBe('Checkout pending');
    expect(humanizeCode('delivery_partner')).toBe('Delivery partner');
    expect(documentTypeLabel('some_new_type')).toBe('Some new type');
  });

  it('labels MOU version storage strings (admin sweep — shared mapping)', () => {
    expect(mouVersionLabel('3.0-34876b7d-bce0-44fb-9550-5dc5fff00791')).toBe('Version 3.0');
    expect(mouVersionLabel('universal')).toBe('Universal Program Holder MOU');
    expect(mouVersionLabel('barber-host-site-pathway-2026-08')).toBe('Host Shop MOU');
    expect(mouVersionLabel(null)).toBe('—');
  });

  it('reads enrollment state the way admin does (enrollment_state wins)', () => {
    expect(enrollmentStatusLabel({ enrollment_state: 'suspended', status: 'active' })).toBe(
      'Suspended',
    );
    expect(enrollmentStatusLabel({ status: 'payment_required' })).toBe('Payment required');
    expect(enrollmentStatusLabel({})).toBe('Status not recorded');
  });
});

describe('dedupeApplicantRows (F2 — one identity rule for assigned applicants)', () => {
  const base = {
    program_id: 'p1',
    application_status: 'pending_admin_review',
    assigned_at: '2026-12-01T00:00:00Z',
  };

  it('collapses case-variant duplicates of the same person', () => {
    const rows = [
      { ...base, application_id: 'a1', applicant_name: 'Jane Doe', applicant_email: 'jane@example.com', applicant_phone: '3175550100' },
      { ...base, application_id: 'a2', applicant_name: 'JANE DOE', applicant_email: 'JANE@example.com', applicant_phone: '3175550100' },
      { ...base, application_id: 'a3', applicant_name: 'John Roe', applicant_email: 'john@example.com', applicant_phone: '3175550199' },
    ];
    const result = dedupeApplicantRows(rows as any);
    expect(result).toHaveLength(2);
    expect(result[0].application_id).toBe('a1');
    expect(result[1].application_id).toBe('a3');
  });

  it('retains namesakes when the roster hides contact details', () => {
    const rows = ['1','2'].map((id) => ({ application_id: id, user_id: id, applicant_name: 'Sam Poe' }));
    expect(dedupeApplicantRows(rows)).toEqual(rows);
  });

  it('merges rows linked transitively through different keys', () => {
    const rows = [
      { ...base, application_id: 'a1', user_id: 'u1', applicant_name: 'Sam Poe', applicant_email: 'sam@old.example', applicant_phone: null },
      { ...base, application_id: 'a2', user_id: 'u1', applicant_name: 'Sam Poe', applicant_email: 'sam@new.example', applicant_phone: '3175550111' },
      { ...base, application_id: 'a3', user_id: null, applicant_name: 'Sam Poe', applicant_email: 'sam@new.example', applicant_phone: '3175550111' },
    ];
    expect(dedupeApplicantRows(rows as any)).toHaveLength(1);
  });

  it('keeps distinct people with the same name but different contact details', () => {
    const rows = [
      { ...base, application_id: 'a1', applicant_name: 'Sam Poe', applicant_email: 'sam1@example.com', applicant_phone: '3175550111' },
      { ...base, application_id: 'a2', applicant_name: 'Sam Poe', applicant_email: 'sam2@example.com', applicant_phone: '3175550222' },
    ];
    expect(dedupeApplicantRows(rows as any)).toHaveLength(2);
  });
});

function previewDb(holderRow: any) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: holderRow, error: null }),
  };
  return {
    from: (table: string) => {
      if (table === 'program_holders') return chain;
      if (table === 'program_holder_programs')
        return {
          select: () => ({
            eq: async () => ({ data: [{ program_id: 'prog-1', status: 'active' }, { program_id: 'historical', status: 'inactive' }, { program_id: 'pending', status: null }], error: null }),
          }),
        };
      throw new Error(`unexpected table ${table}`);
    },
  };
}

describe('resolveVerifiedPreviewHolder (F1 — fail-closed preview identity)', () => {
  const profile: any = {
    id: 'user-1',
    role: 'program_holder',
    program_holder_id: 'holder-1',
  };

  it('serves the holder when both identity links agree', async () => {
    const db = previewDb({ id: 'holder-1', user_id: 'user-1', status: 'active', features: {} });
    await expect(resolveVerifiedPreviewHolder(db, profile)).resolves.toEqual({
      holderId: 'holder-1',
      programIds: ['prog-1'],
    });
  });

  it('fails closed instead of serving a different holder when links disagree', async () => {
    const db = previewDb({ id: 'holder-1', user_id: 'someone-else', status: 'active', features: {} });
    await expect(resolveVerifiedPreviewHolder(db, profile)).rejects.toThrow('REDIRECT:/unauthorized');
  });

  it('sends a not-live holder back to its admin record', async () => {
    const db = previewDb({ id: 'holder-1', user_id: 'user-1', status: 'archived', features: {} });
    await expect(resolveVerifiedPreviewHolder(db, profile)).rejects.toThrow(
      'preview=holder-not-active',
    );
  });

  it('returns null for a profile with no holder link', async () => {
    const db = previewDb(null);
    await expect(
      resolveVerifiedPreviewHolder(db, { ...profile, program_holder_id: null }),
    ).resolves.toBeNull();
  });
});

describe('career feed partitioning (F7 — no unrelated postings presented as tailored)', () => {
  it('separates postings that mention the holder programs', () => {
    const jobs = [
      { title: 'CNA — Certified Nursing Assistant', description: 'Care role', skills_required: [] },
      { title: 'HVAC Technician', description: 'Install and service heating systems', skills_required: ['EPA 608'] },
    ];
    const programs = [{ title: 'HVAC Technician', name: null, credential_name: null, slug: 'hvac-technician' }];
    const { matching, other } = partitionJobsForHolder(jobs as any, programs as any);
    expect(matching.map((j: any) => j.title)).toEqual(['HVAC Technician']);
    expect(other.map((j: any) => j.title)).toEqual(['CNA — Certified Nursing Assistant']);
  });
});

describe('roster production filter (F2 — QA fixture staff stay out of holder directories)', () => {
  it('excludes QA-named staff personas with ordinary emails', () => {
    expect(
      isProductionRosterProfile({ id: 'x', full_name: 'QA Admin', email: 'qa.admin@school.org' } as any),
    ).toBe(false);
    expect(
      isProductionRosterProfile({ id: 'x', full_name: 'QA Staff', email: 'qa.staff@school.org' } as any),
    ).toBe(false);
  });

  it('keeps real people whose names merely start with the letters', () => {
    expect(
      isProductionRosterProfile({ id: 'x', full_name: 'Qadir Ahmed', email: 'qadir@school.org' } as any),
    ).toBe(true);
    expect(
      isProductionRosterProfile({ id: 'x', full_name: 'Elizabeth Greene', email: 'elizabeth@school.org' } as any),
    ).toBe(true);
  });
});

import {
  enrollmentFundingSource,
  fundingOptionsForProgram,
  fundingSourceLabel,
  workforceFundingOfferedFor,
  workforceSourceOfferedFor,
} from '@/lib/programs/funding-options';
import {
  creditedHoursTotal,
  formatHours,
  hourEntryLabel,
  roundHours,
} from '@/lib/apprenticeship/hours-summary';
import { visibleObjectives } from '@/lib/lms/visible-objectives';
import { interviewAnswerDisplayValue } from '@/lib/paris/admissions/interview-engine';

describe('funding options (application-flow D1 — beauty is self-pay only)', () => {
  const surfaceOptions = [
    { value: 'self_pay', label: 'Self-pay / Payment plan' },
    { value: 'wioa', label: 'WIOA / WorkOne funding' },
    { value: 'wrg', label: 'Workforce Ready Grant' },
    { value: 'jri', label: 'Job Ready Indy / Reentry funding' },
    { value: 'employer_sponsored', label: 'Employer sponsored' },
    { value: 'not_sure', label: 'Not sure yet' },
  ];
  const valuesFor = (slug: string) =>
    fundingOptionsForProgram(slug, surfaceOptions).map((option) => option.value);

  it('never offers workforce funding for any beauty program', () => {
    for (const slug of [
      'barber-apprenticeship',
      'cosmetology-apprenticeship',
      'esthetician-apprenticeship',
      'nail-technician-apprenticeship',
    ]) {
      expect(valuesFor(slug)).toEqual(['self_pay', 'employer_sponsored', 'not_sure']);
      expect(workforceFundingOfferedFor(slug)).toBe(false);
    }
  });

  it('offers WIOA + WRG only for the verified HVAC program', () => {
    expect(valuesFor('hvac-technician')).toContain('wioa');
    expect(valuesFor('hvac-technician')).toContain('wrg');
    expect(workforceSourceOfferedFor('hvac-technician', 'wioa')).toBe(true);
  });

  it('offers WRG but not WIOA for CDL (registry verifies WRG only)', () => {
    expect(valuesFor('cdl-training')).toContain('wrg');
    expect(valuesFor('cdl-training')).not.toContain('wioa');
    expect(workforceSourceOfferedFor('cdl-training', 'wioa')).toBe(false);
    expect(workforceSourceOfferedFor('cdl-training', 'wrg')).toBe(true);
  });

  it('offers no workforce funding for unverified programs or no program', () => {
    expect(valuesFor('medical-assistant')).not.toContain('wioa');
    expect(valuesFor('medical-assistant')).not.toContain('wrg');
    expect(fundingOptionsForProgram(null, surfaceOptions).map((o) => o.value)).toEqual([
      'self_pay',
      'employer_sponsored',
      'not_sure',
    ]);
  });

  it('labels stored funding values for applicants', () => {
    expect(fundingSourceLabel('wioa')).toBe('WIOA / WorkOne funding');
    expect(fundingSourceLabel('self_pay')).toBe('Self-pay / Payment plan');
    expect(fundingSourceLabel('')).toBe('Not selected');
    expect(fundingSourceLabel(null)).toBe('Not selected');
  });
});

describe('canonical apprentice hours (apprentice-pages sweep)', () => {
  it('rounds away floating point dust', () => {
    expect(roundHours(1199.0299999999997)).toBe(1199.03);
    expect(formatHours(1199.0299999999997)).toBe('1,199.03');
    expect(formatHours(1548.54)).toBe('1,548.54');
    expect(formatHours(2000)).toBe('2,000');
  });

  it('credited total includes verified transfer hours only', () => {
    expect(
      creditedHoursTotal({ approvedOjlHours: 1199.03, transferHours: 349.51, transferHoursVerified: true }),
    ).toBe(1548.54);
    expect(
      creditedHoursTotal({ approvedOjlHours: 1199.03, transferHours: 349.51, transferHoursVerified: false }),
    ).toBe(1199.03);
    expect(creditedHoursTotal({ approvedOjlHours: 10, transferHours: null })).toBe(10);
  });

  it('labels machine-code hour entries for humans', () => {
    expect(hourEntryLabel({ notes: 'VERIFIED_WEEK_RECON_20261016_JW', source_type: 'manual' })).toBe(
      'Verified weekly hours reconciliation',
    );
    expect(hourEntryLabel({ notes: 'ADMIN-HOURS-2026-10-04-JORDAN-40', source_type: 'manual' })).toBe(
      'Hours recorded by Elevate staff',
    );
    expect(hourEntryLabel({ notes: 'Shop work at Kountry Kutz', source_type: 'ojl' })).toBe(
      'Shop work at Kountry Kutz',
    );
    expect(hourEntryLabel({ notes: null, source_type: 'timeclock' })).toBe('Timeclock shift');
    expect(hourEntryLabel({ notes: null, source_type: null })).toBe('Apprenticeship work');
  });
});

describe('visible objectives (learner D6 — bare section codes are not objectives)', () => {
  it('drops bare codes and keeps real objective text', () => {
    expect(visibleObjectives(['3.4.1', '3.4.2', 'Explain debits and credits', '  '])).toEqual([
      'Explain debits and credits',
    ]);
    expect(visibleObjectives('not-an-array')).toEqual([]);
    expect(visibleObjectives(null)).toEqual([]);
    expect(visibleObjectives(['1. Introduction to ledgers'])).toEqual(['1. Introduction to ledgers']);
  });
});

describe('PARIS interview display values (application-flow D2)', () => {
  it('shows labels, never raw slugs, in confirmations', () => {
    const answers = { program: 'barber-apprenticeship' } as any;
    expect(interviewAnswerDisplayValue('fundingSource', 'self_pay', 'en', answers)).toBe('Self-pay');
    expect(interviewAnswerDisplayValue('fundingSource', 'wioa', 'en', { program: 'hvac-technician' } as any)).toBe(
      'WIOA / WorkOne',
    );
    expect(interviewAnswerDisplayValue('employmentStatus', 'part_time', 'en', answers)).toBe('Part-time');
    expect(interviewAnswerDisplayValue('program', 'barber-apprenticeship', 'en', answers)).toBe(
      'Barber Apprenticeship',
    );
  });
});

describe('enrollment funding handoff', () => {
  it('uses the verified source and honors eligible explicit choices', () => {
    expect(enrollmentFundingSource('cdl-training', 'funded')).toBe('wrg');
    expect(enrollmentFundingSource('hvac-technician', 'funded', 'wrg')).toBe('wrg');
    expect(enrollmentFundingSource('barber-apprenticeship', 'funded')).toBeNull();
  });
  it('separates recognized partner enrollment from public funding', () => {
    expect(enrollmentFundingSource('cna', 'partner')).toBe('agency_funding');
    expect(enrollmentFundingSource('barber-apprenticeship', 'partner')).toBeNull();
    expect(enrollmentFundingSource('cna', 'funded')).toBeNull();
  });
});

import { holderAgreementVersion } from '@/lib/program-holder/mou-signatures';
import { ACHIEVE_HOLDER_ID } from '@/lib/program-holder/achieve-holder';

describe('legacy holder signature attribution', () => {
  it('requires the holder-specific agreement version', () => {
    expect(holderAgreementVersion('holder-a', '3.0-holder-a')).toBe(true);
    expect(holderAgreementVersion('holder-a', '3.0-holder-b')).toBe(false);
    expect(holderAgreementVersion('holder-a', 'barber-host-site-pathway-2026-08')).toBe(false);
  });
  it('scopes the versioned CNA agreement to its holder', () => {
    const version = `achieve-cna-mou-${'1'.repeat(64)}-a31a8d49-02f7-4c92-9ce6-702cae16ec84`;
    expect(holderAgreementVersion(ACHIEVE_HOLDER_ID, version)).toBe(true);
    expect(holderAgreementVersion('another-holder', version)).toBe(false);
  });
});
