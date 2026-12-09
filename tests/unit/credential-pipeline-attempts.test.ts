// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const m = vi.hoisted(() => ({
  eligibilityRow: null as Row | null,
  liveEligible: false,
  attempts: [] as Row[],
  insertedAttempts: [] as Row[],
  programCredential: { exam_fee_payer: 'self_pay', exam_fee_cents: 2000 } as Row | null,
}));

vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => database(),
  createAdminClient: () => database(),
}));

vi.mock('@/lib/services/exam-eligibility', () => ({
  checkExamEligibility: async (learnerId: string, credentialId: string, programId: string) => ({
    learnerId,
    credentialId,
    programId,
    isEligible: m.liveEligible,
    blockingReason: m.liveEligible ? null : 'Domains not covered',
    domains: [],
    evaluatedAt: new Date().toISOString(),
  }),
}));

vi.mock('@/lib/audit-context', () => ({
  setAuditContext: async () => undefined,
}));

import {
  ensureCredentialAttemptOnCourseCompletion,
  startCredentialAttempt,
} from '@/lib/services/credential-pipeline';

const learnerId = '11111111-1111-4111-8111-111111111111';
const credentialId = 'd37ae8a2-9297-44d1-83db-fa7ef375b796';
const programId = '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7';

function database() {
  return {
    from(table: string) {
      let headCount = false;
      let insertValues: Row | null = null;
      const query: any = {
        select: (_columns?: unknown, opts?: { count?: string; head?: boolean }) => {
          if (opts?.head) headCount = true;
          return query;
        },
        eq: () => query,
        is: () => query,
        order: () => query,
        limit: () => query,
        insert: (values: Row) => {
          insertValues = values;
          return query;
        },
        async maybeSingle() {
          if (insertValues) {
            const row = { id: `attempt-${m.insertedAttempts.length + 1}`, ...insertValues };
            m.insertedAttempts.push(row);
            m.attempts.push(row);
            return { data: { id: row.id }, error: null };
          }
          if (table === 'learner_exam_eligibility') {
            return { data: m.eligibilityRow, error: null };
          }
          if (table === 'credential_attempts') {
            const latest = [...m.attempts].sort((a, b) =>
              String(b.attempted_at).localeCompare(String(a.attempted_at)),
            )[0];
            return { data: latest ?? null, error: null };
          }
          if (table === 'program_credentials') {
            return { data: m.programCredential, error: null };
          }
          return { data: null, error: null };
        },
        // The attempt-count query awaits the builder directly.
        then(resolve: (value: unknown) => void) {
          if (headCount) {
            resolve({ count: m.attempts.length, data: null, error: null });
            return;
          }
          resolve({ data: null, error: null });
        },
      };
      return query;
    },
  };
}

beforeEach(() => {
  m.eligibilityRow = null;
  m.liveEligible = false;
  m.attempts = [];
  m.insertedAttempts = [];
  m.programCredential = { exam_fee_payer: 'self_pay', exam_fee_cents: 2000 };
});

describe('startCredentialAttempt eligibility gate', () => {
  it('accepts a persisted eligible summary row', async () => {
    m.eligibilityRow = { is_eligible: true };
    const result = await startCredentialAttempt(learnerId, credentialId, programId);
    expect(result).toMatchObject({ attemptId: 'attempt-1' });
    expect(m.insertedAttempts).toHaveLength(1);
  });

  it('falls back to the live evaluation when no summary row was persisted (v2/FK case)', async () => {
    // Production reality: evaluate_exam_eligibility_v2 skips its summary
    // write because learner_exam_eligibility.domain_key has an FK, so the
    // table stays empty even for eligible learners.
    m.eligibilityRow = null;
    m.liveEligible = true;
    const result = await startCredentialAttempt(learnerId, credentialId, programId);
    expect(result).toMatchObject({ attemptId: 'attempt-1' });
  });

  it('still refuses a learner who is not eligible by either check', async () => {
    m.eligibilityRow = null;
    m.liveEligible = false;
    const result = await startCredentialAttempt(learnerId, credentialId, programId);
    expect(result).toEqual({ error: 'Learner is not eligible for this credential' });
    expect(m.insertedAttempts).toHaveLength(0);
  });

  it('never overrides a persisted not-eligible row with the live evaluation', async () => {
    m.eligibilityRow = { is_eligible: false };
    m.liveEligible = true;
    const result = await startCredentialAttempt(learnerId, credentialId, programId);
    expect(result).toEqual({ error: 'Learner is not eligible for this credential' });
    expect(m.insertedAttempts).toHaveLength(0);
  });
});

describe('ensureCredentialAttemptOnCourseCompletion', () => {
  it('creates the first attempt for an eligible completer', async () => {
    m.liveEligible = true;
    const result = await ensureCredentialAttemptOnCourseCompletion(learnerId, credentialId, programId);
    expect(result).toEqual({ attemptId: 'attempt-1', created: true });
  });

  it('is idempotent while an attempt is open', async () => {
    m.attempts = [
      { id: 'attempt-open', passed: null, completed_at: null, attempted_at: '2026-12-08T00:00:00Z' },
    ];
    const result = await ensureCredentialAttemptOnCourseCompletion(learnerId, credentialId, programId);
    expect(result).toEqual({ attemptId: 'attempt-open', created: false, reason: 'attempt_in_progress' });
    expect(m.insertedAttempts).toHaveLength(0);
  });

  it('does not create another attempt after a pass', async () => {
    m.attempts = [
      { id: 'attempt-passed', passed: true, completed_at: '2026-12-08T00:00:00Z', attempted_at: '2026-12-08T00:00:00Z' },
    ];
    const result = await ensureCredentialAttemptOnCourseCompletion(learnerId, credentialId, programId);
    expect(result).toEqual({ attemptId: 'attempt-passed', created: false, reason: 'already_passed' });
    expect(m.insertedAttempts).toHaveLength(0);
  });

  it('starts a fresh attempt after a closed, unpassed attempt', async () => {
    m.attempts = [
      { id: 'attempt-failed', passed: false, completed_at: '2026-12-01T00:00:00Z', attempted_at: '2026-12-01T00:00:00Z' },
    ];
    m.liveEligible = true;
    const result = await ensureCredentialAttemptOnCourseCompletion(learnerId, credentialId, programId);
    expect(result).toEqual({ attemptId: 'attempt-1', created: true });
  });

  it('creates nothing when the learner is not eligible', async () => {
    m.liveEligible = false;
    const result = await ensureCredentialAttemptOnCourseCompletion(learnerId, credentialId, programId);
    expect(result.created).toBe(false);
    expect(result.attemptId).toBeNull();
    expect(m.insertedAttempts).toHaveLength(0);
  });
});
