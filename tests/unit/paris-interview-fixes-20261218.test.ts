/**
 * PARIS interview fixes (Elizabeth's orders, Dec 18, 2026):
 *
 * 1. Cosmetology applicants could not find their program — the choice
 *    carried only the catalog title "Hair Stylist Apprenticeship". The
 *    combined "Cosmetology / Hairstylist" / "Cosmetología / Estilista"
 *    label names both, and selecting it still records the cosmetology
 *    program (slug cosmetology-apprenticeship).
 * 2. The interview now opens with an explicit English / Español choice and
 *    every engine string — questions, options, confirmations — exists in
 *    both languages; driving the same interview in either language asks
 *    the same fields with fully translated prompts.
 * 3. A referral step (optional, skippable, never blocking) offers the real
 *    approved host shops — name + area from the shop records — plus a
 *    "My shop isn't listed" free-text follow-up and a "No one" skip. The
 *    chosen shop's label (and, via the picker helper, its record id) lands
 *    on the application payload.
 * 4. ITINs are validated as ITINs (IRS format) and classified distinctly
 *    from SSNs for secure storage.
 */
import { describe, expect, it } from 'vitest';

process.env.SSN_SALT = process.env.SSN_SALT || 'paris-interview-fixes-test-salt';

import {
  applicationProgramOptionLabel,
  COSMETOLOGY_PROGRAM_SLUG,
} from '@/lib/programs/application-program-options';
import {
  hostShopOptionLabel,
  resolveReferralShopId,
  type HostShopOption,
} from '@/lib/applications/host-shop-options';
import {
  applyInterviewAnswer,
  applicationInterviewReadyForSubmission,
  confirmPendingInterviewAnswer,
  createApplicationInterviewState,
  getNextApplicationInterviewQuestion,
  interviewStateToApplicationPayload,
  REFERRAL_NONE,
  REFERRAL_NOT_LISTED,
  type ApplicationInterviewLocale,
  type ApplicationInterviewState,
} from '@/lib/paris/admissions/interview-engine';
import {
  classifyTaxId,
  isValidITIN,
  isValidTaxId,
  prepareTaxIdForStorage,
} from '@/lib/security/ssn';
import {
  applicationStatusTrackUrl,
  CLOSED_APPLICATION_STATUSES,
  duplicateApplicationMessage,
  findBlockingApplication,
  isClosedApplicationStatus,
} from '@/lib/applications/duplicate-application';
import { readFileSync } from 'node:fs';

const SHOPS: HostShopOption[] = [
  { id: 'shop-executive-cuts', name: 'Executive Cuts', city: 'Lafayette', state: 'IN' },
  { id: 'shop-dbo', name: 'DBO Hair Studios', city: 'Indianapolis', state: 'IN' },
  { id: 'shop-salon-saloon', name: 'Salon Saloon', city: 'Niles', state: 'MI' },
];

const ANSWERS: Record<string, string> = {
  firstName: 'Michelle',
  lastName: 'Pavon',
  dateOfBirth: '1990-01-01',
  email: 'michelle@example.com',
  phone: '3175550100',
  address: '123 Main Street',
  city: 'Indianapolis',
  state: 'IN',
  zipCode: '46204',
  program: COSMETOLOGY_PROGRAM_SLUG,
  goals: 'Work as a cosmetologist in a salon',
  fundingSource: 'self_pay',
  employmentStatus: 'unemployed',
  highestEducation: 'High school diploma',
  hasHostShop: 'no',
  transferHours: '0',
  idType: 'drivers_license',
  idState: 'IN',
  idExpiration: '2030-01-31',
  referral: REFERRAL_NONE,
  applicationCertification: 'yes',
};

/** Drive the engine exactly as the interview route does, confirming criticals. */
function driveInterview(
  locale: ApplicationInterviewLocale,
  answers: Record<string, string> = ANSWERS,
): { state: ApplicationInterviewState; seen: Array<{ field: string; prompt: string; required: boolean }> } {
  let state = createApplicationInterviewState(locale);
  const seen: Array<{ field: string; prompt: string; required: boolean }> = [];
  for (let step = 0; step < 80; step += 1) {
    if (state.pendingConfirmation) {
      state = confirmPendingInterviewAnswer(state);
      continue;
    }
    const question = getNextApplicationInterviewQuestion(state);
    if (!question) break;
    seen.push({ field: question.field, prompt: question.prompt, required: question.required });
    state = applyInterviewAnswer(state, question.field, answers[question.field] ?? 'test', false);
  }
  return { state, seen };
}

describe('cosmetology program choice', () => {
  it('labels the cosmetology choice "Cosmetology / Hairstylist" in English', () => {
    expect(
      applicationProgramOptionLabel(
        { slug: 'cosmetology-apprenticeship', title: 'Hair Stylist Apprenticeship' },
        'en',
      ),
    ).toBe('Cosmetology / Hairstylist');
  });

  it('labels the cosmetology choice "Cosmetología / Estilista" in Spanish', () => {
    expect(
      applicationProgramOptionLabel(
        { slug: 'cosmetology-apprenticeship', title: 'Hair Stylist Apprenticeship' },
        'es',
      ),
    ).toBe('Cosmetología / Estilista');
  });

  it('keeps every other program on its catalog title', () => {
    expect(
      applicationProgramOptionLabel({ slug: 'barber-apprenticeship', title: 'Barber Apprenticeship' }, 'en'),
    ).toBe('Barber Apprenticeship');
    expect(
      applicationProgramOptionLabel({ slug: 'barber-apprenticeship', title: 'Barber Apprenticeship' }, 'es'),
    ).toBe('Barber Apprenticeship');
  });

  it('records the cosmetology program when the combined choice is selected', () => {
    const { state } = driveInterview('en');
    expect(state.answers.program).toBe('cosmetology-apprenticeship');
    const payload = interviewStateToApplicationPayload(state);
    expect(payload.program).toBe('cosmetology-apprenticeship');
    expect(payload.programSlug).toBe('cosmetology-apprenticeship');
  });
});

describe('language choice covers the whole interview', () => {
  it('asks the same fields in the same order in English and Spanish', () => {
    const en = driveInterview('en');
    const es = driveInterview('es');
    expect(es.seen.map((q) => q.field)).toEqual(en.seen.map((q) => q.field));
    expect(en.seen.length).toBeGreaterThan(15);
  });

  it('translates every prompt — no English string leaks into the Spanish interview', () => {
    const en = driveInterview('en');
    const es = driveInterview('es');
    for (let i = 0; i < en.seen.length; i += 1) {
      expect(es.seen[i].prompt.trim().length).toBeGreaterThan(0);
      expect(es.seen[i].prompt).not.toBe(en.seen[i].prompt);
    }
  });

  it('completes and is ready for submission in both languages', () => {
    expect(applicationInterviewReadyForSubmission(driveInterview('en').state)).toBe(true);
    expect(applicationInterviewReadyForSubmission(driveInterview('es').state)).toBe(true);
  });

  it('offers the referral fallbacks in both languages', () => {
    // Ask the referral question directly in each locale.
    const almostDone = (locale: ApplicationInterviewLocale) => {
      const { state } = driveInterview(locale);
      const reopened: ApplicationInterviewState = {
        ...state,
        answers: { ...state.answers, referral: '', applicationCertification: '' },
        confirmed: state.confirmed.filter((f) => f !== 'applicationCertification'),
      };
      return getNextApplicationInterviewQuestion(reopened);
    };
    const enQ = almostDone('en');
    const esQ = almostDone('es');
    expect(enQ?.field).toBe('referral');
    expect(esQ?.field).toBe('referral');
    expect(enQ?.options?.map((o) => o.label)).toEqual(["My shop isn't listed", 'No one referred me']);
    expect(esQ?.options?.map((o) => o.label)).toEqual(['Mi salón no está en la lista', 'Nadie me recomendó']);
  });
});

describe('referral step and host-shop picker', () => {
  it('renders picker choices from the shop records — name plus the record’s own area', () => {
    expect(hostShopOptionLabel(SHOPS[0])).toBe('Executive Cuts — Lafayette, IN');
    expect(hostShopOptionLabel(SHOPS[1])).toBe('DBO Hair Studios — Indianapolis, IN');
    expect(hostShopOptionLabel(SHOPS[2])).toBe('Salon Saloon — Niles, MI');
    expect(hostShopOptionLabel({ id: 'x', name: 'B-52\'s Barber Shop', city: '', state: '' })).toBe("B-52's Barber Shop");
  });

  it('resolves a picked shop label back to that shop record’s id', () => {
    expect(resolveReferralShopId(SHOPS, 'DBO Hair Studios — Indianapolis, IN')).toBe('shop-dbo');
    expect(resolveReferralShopId(SHOPS, 'Executive Cuts — Lafayette, IN')).toBe('shop-executive-cuts');
    expect(resolveReferralShopId(SHOPS, 'Some unlisted salon')).toBeNull();
    expect(resolveReferralShopId(SHOPS, '')).toBeNull();
    expect(resolveReferralShopId(SHOPS, undefined)).toBeNull();
  });

  it('is asked once, marked optional, after the required questions and before certification', () => {
    const { seen } = driveInterview('en');
    const referralStep = seen.find((q) => q.field === 'referral');
    expect(referralStep).toBeDefined();
    expect(referralStep?.required).toBe(false);
    const order = seen.map((q) => q.field);
    expect(order.indexOf('referral')).toBeLessThan(order.indexOf('applicationCertification'));
    expect(order.filter((f) => f === 'referral')).toHaveLength(1);
  });

  it('never blocks submission — an unanswered referral still leaves the application ready', () => {
    const { state } = driveInterview('en');
    const withoutReferral: ApplicationInterviewState = {
      ...state,
      answers: { ...state.answers, referral: '' },
    };
    expect(applicationInterviewReadyForSubmission(withoutReferral)).toBe(true);
    expect(interviewStateToApplicationPayload(withoutReferral).referral).toBeUndefined();
  });

  it('carries a picked shop into the application payload', () => {
    const label = hostShopOptionLabel(SHOPS[1]);
    const { state } = driveInterview('en', { ...ANSWERS, referral: label });
    const payload = interviewStateToApplicationPayload(state);
    expect(payload.referral).toBe('DBO Hair Studios — Indianapolis, IN');
    expect(payload.howDidYouHear).toBe('DBO Hair Studios — Indianapolis, IN');
    expect(resolveReferralShopId(SHOPS, state.answers.referral)).toBe('shop-dbo');
  });

  it('carries the free-text name when the shop is not listed', () => {
    const answers = { ...ANSWERS, referral: REFERRAL_NOT_LISTED, referralName: 'DBO Hair Studios — Evelyn Estevez' };
    const { state, seen } = driveInterview('en', answers);
    expect(seen.map((q) => q.field)).toContain('referralName');
    const payload = interviewStateToApplicationPayload(state);
    expect(payload.referral).toBe('DBO Hair Studios — Evelyn Estevez');
    expect(payload.howDidYouHear).toBe('DBO Hair Studios — Evelyn Estevez');
  });

  it('records no referral when the applicant skips with "none"', () => {
    const { state } = driveInterview('en');
    const payload = interviewStateToApplicationPayload(state);
    expect(payload.referral).toBeUndefined();
    expect(payload.howDidYouHear).toBeUndefined();
  });
});

describe('duplicate handling — closed records never block (defect 5)', () => {
  it('treats withdrawn, rejected, and duplicate-marked records as closed', () => {
    expect([...CLOSED_APPLICATION_STATUSES]).toEqual(['rejected', 'withdrawn', 'duplicate']);
    expect(isClosedApplicationStatus('withdrawn')).toBe(true);
    expect(isClosedApplicationStatus('rejected')).toBe(true);
    expect(isClosedApplicationStatus('duplicate')).toBe(true);
    expect(isClosedApplicationStatus('submitted')).toBe(false);
    expect(isClosedApplicationStatus('under_review')).toBe(false);
    expect(isClosedApplicationStatus(null)).toBe(false);
  });

  /** Minimal PostgREST-style stub that HONORS the status exclusion filter. */
  function stubDb(rows: Array<Record<string, unknown>>) {
    return {
      from: () => {
        let result = [...rows];
        const chain: any = {
          select: () => chain,
          eq: (column: string, value: string) => {
            result = result.filter((row) => String(row[column]) === value);
            return chain;
          },
          or: () => chain,
          not: (column: string, _op: string, filter: string) => {
            const excluded = [...filter.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
            result = result.filter((row) => !excluded.includes(String(row[column])));
            return chain;
          },
          order: () => Promise.resolve({ data: result, error: null }),
        };
        return chain;
      },
    };
  }

  const matches = (
    application: { program_id: string | null },
    programId: string,
  ) => application.program_id === programId;

  it('a withdrawn record does not trigger the duplicate block', async () => {
    const db = stubDb([
      {
        id: 'old-1',
        reference_number: 'EFH-OLD1',
        public_status_token: 'token-old',
        status: 'withdrawn',
        program_id: 'prog-cosmetology',
        program_slug: 'cosmetology-apprenticeship',
        program_interest: 'cosmetology-apprenticeship',
        normalized_email: 'michelle@example.com',
        normalized_phone: '3175550100',
      },
    ]);
    const blocking = await findBlockingApplication(
      db as any,
      { email: 'michelle@example.com', phone: '3175550100', programId: 'prog-cosmetology', programSlug: 'cosmetology-apprenticeship' },
      matches as any,
    );
    expect(blocking).toBeNull();
  });

  it('an active record with matching contact carries the reference but never the status token', async () => {
    const db = stubDb([
      {
        id: 'active-1',
        reference_number: 'EFH-ACT1',
        public_status_token: 'token-active',
        status: 'submitted',
        program_id: 'prog-cosmetology',
        program_slug: 'cosmetology-apprenticeship',
        program_interest: 'cosmetology-apprenticeship',
        normalized_email: 'michelle@example.com',
        normalized_phone: '3175550100',
      },
    ]);
    const blocking = await findBlockingApplication(
      db as any,
      { email: 'michelle@example.com', phone: '3175550100', programId: 'prog-cosmetology', programSlug: 'cosmetology-apprenticeship' },
      matches as any,
    );
    expect(blocking?.reference_number).toBe('EFH-ACT1');
    expect(blocking).not.toHaveProperty('public_status_token');
    const unverified = await findBlockingApplication(db as any, { email: 'michelle@example.com', phone: '3175550101', programId: 'prog-cosmetology', programSlug: 'cosmetology-apprenticeship' }, matches as any);
    expect(unverified).toBeNull();
  });

  it('the uniqueness migration excludes withdrawn/rejected/duplicate in the index itself', () => {
    const sql = readFileSync(
      'supabase/migrations/20261218090000_fix_applicant_uniqueness_exclude_closed.sql',
      'utf8',
    );
    expect(sql).toContain('DROP INDEX IF EXISTS public.unique_applicant_per_program');
    expect(sql).toContain(
      "status NOT IN ('rejected', 'waitlisted', 'withdrawn', 'duplicate')",
    );
  });

  it('the duplicate message gives a working path in English', () => {
    const message = duplicateApplicationMessage('en', {
      referenceNumber: 'EFH-ACT1',
      admissionsPhone: 'PHONE-123',
    });
    expect(message).toContain('EFH-ACT1');
    expect(message).toContain('/apply/track?id=EFH-ACT1');
    expect(message).toContain('PHONE-123');
    expect(message).toContain('no account or password needed');
    expect(applicationStatusTrackUrl('EFH-ACT1')).toBe('/apply/track?id=EFH-ACT1');
  });

  it('the duplicate message renders in Spanish when Spanish is chosen', () => {
    const message = duplicateApplicationMessage('es', {
      referenceNumber: 'EFH-ACT1',
      admissionsPhone: 'PHONE-123',
    });
    expect(message).toContain('Ya existe una solicitud activa para este programa');
    expect(message).toContain('EFH-ACT1');
    expect(message).toContain('/apply/track?id=EFH-ACT1');
    expect(message).toContain('PHONE-123');
    expect(message).toContain('no necesita una cuenta ni contraseña');
    expect(message).not.toContain('already exists');
  });
});

describe('ITIN validation and typing', () => {
  it('accepts IRS-format ITINs across every valid middle range', () => {
    for (const itin of ['900-50-0001', '999-65-1234', '900-70-0001', '900-88-0001', '900-90-0001', '900-92-0001', '900-94-0001', '900-99-0001']) {
      expect(isValidITIN(itin), itin).toBe(true);
      expect(isValidTaxId(itin), itin).toBe(true);
    }
  });

  it('rejects 9-series numbers outside the ITIN ranges and non-ITIN shapes', () => {
    for (const bad of ['900-66-0001', '900-89-0001', '900-93-0001', '900-49-0001', '123-45-6789', '9005000012', '900-50-001', '999-99-9999']) {
      expect(isValidITIN(bad), bad).toBe(false);
    }
  });

  it('classifies ITINs as itin and SSNs as ssn, never confusing the two', () => {
    expect(classifyTaxId('900-50-0001')).toBe('itin');
    expect(classifyTaxId('123-45-6789')).toBe('ssn');
    expect(classifyTaxId('000-00-0000')).toBeNull();
    // A 9-series number outside the ITIN ranges is NOT accepted as an ITIN;
    // it falls through to the codebase's existing SSN validator, exactly as
    // the prepared patch specifies — the ITIN label is only ever applied to
    // a true IRS-format ITIN.
    expect(classifyTaxId('900-66-0001')).toBe('ssn');
  });

  it('prepares storage labeled by the classified type, hash + last4 only', () => {
    const itin = prepareTaxIdForStorage('900-50-0001');
    expect(itin.tax_id_type).toBe('itin');
    expect(itin.ssn_last4).toBe('0001');
    expect(itin.ssn_hash).not.toContain('900500001');
    const ssn = prepareTaxIdForStorage('123-45-6789');
    expect(ssn.tax_id_type).toBe('ssn');
    expect(ssn.ssn_last4).toBe('6789');
    expect(() => prepareTaxIdForStorage('000-00-0000')).toThrow();
    expect(() => prepareTaxIdForStorage('1234')).toThrow();
  });
});
