import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/certificates/issue-certificate', () => ({
  issueCertificate: vi.fn(),
}));

import { issueCertificate } from '@/lib/certificates/issue-certificate';
import { recordCloseoutCredential } from '@/lib/lms/record-closeout-credential';

const issueMock = vi.mocked(issueCertificate);

/** Minimal chainable fake covering the helper's exact call patterns. */
function makeFakeDb(options: {
  mappings?: any[];
  existingLearnerCreds?: Record<string, any[]>;
  programCourseIds?: string[];
  completedCourseCount?: number;
}) {
  const inserts: Array<{ table: string; row: any }> = [];
  const upserts: Array<{ table: string; row: any }> = [];

  function builder(table: string) {
    const state: { op: string; row?: any } = { op: 'select' };
    const resolve = () => {
      if (state.op === 'insert') {
        inserts.push({ table, row: state.row });
        return { data: { id: `${table}-new-1` }, error: null };
      }
      if (state.op === 'upsert') {
        upserts.push({ table, row: state.row });
        return { data: { id: `${table}-upserted-1` }, error: null };
      }
      if (table === 'program_credentials') return { data: options.mappings ?? [], error: null };
      if (table === 'learner_credentials') {
        // keyed by the credential_id eq() in the chain — the fake tracks it via state below
        return { data: (state as any).existing ?? [], error: null };
      }
      if (table === 'program_courses')
        return {
          data: (options.programCourseIds ?? []).map((course_id) => ({ course_id })),
          error: null,
        };
      if (table === 'course_enrollments')
        return { data: null, count: options.completedCourseCount ?? 0, error: null };
      return { data: [], error: null };
    };
    const b: any = {
      select: (..._args: any[]) => b,
      eq: (col: string, val: any) => {
        if (table === 'learner_credentials' && col === 'credential_id') {
          (state as any).existing = options.existingLearnerCreds?.[val] ?? [];
        }
        return b;
      },
      is: () => b,
      in: () => b,
      limit: () => b,
      insert: (row: any) => {
        state.op = 'insert';
        state.row = row;
        return b;
      },
      upsert: (row: any) => {
        state.op = 'upsert';
        state.row = row;
        return b;
      },
      single: async () => resolve(),
      then: (onFulfilled: any, onRejected: any) =>
        Promise.resolve(resolve()).then(onFulfilled, onRejected),
    };
    return b;
  }

  return { db: { from: (table: string) => builder(table) } as any, inserts, upserts };
}

const input = {
  enrollmentId: 'enroll-1',
  userId: 'user-1',
  programId: 'program-1',
  programName: 'Bookkeeping & QuickBooks',
  studentName: 'Test Student',
  studentEmail: 'student@example.com',
  totalHours: 120,
  trainingEndDate: '2026-12-13',
  certificateIssuedDate: '2026-12-21',
};

const elevateMapping = {
  credential_id: 'registry-completion',
  credential_registry: { name: 'Certificate of Completion', issuing_authority: 'Elevate for Humanity' },
};
const externalMapping = {
  credential_id: 'registry-icbp',
  credential_registry: {
    name: 'Intuit Certified Bookkeeping Professional',
    issuing_authority: 'Intuit',
  },
};

beforeEach(() => {
  issueMock.mockReset();
  issueMock.mockResolvedValue({
    success: true,
    alreadyIssued: false,
    certificate: {
      id: 'cert-1',
      certificate_number: 'EFH-TEST-1',
      student_name: input.studentName,
      program_name: input.programName,
      completion_date: '2026-12-21',
      issued_at: '2026-12-21T12:00:00.000Z',
      verification_url: 'https://example.test/verify/x',
      url: 'https://example.test/certificates/cert-1',
    },
  });
});

describe('recordCloseoutCredential', () => {
  it('writes the certificate, the institutional credential row, and the transcript', async () => {
    const { db, inserts, upserts } = makeFakeDb({
      mappings: [elevateMapping, externalMapping],
      programCourseIds: ['course-1', 'course-2'],
      completedCourseCount: 2,
    });
    const result = await recordCloseoutCredential(db, input);
    expect(result.errors).toEqual([]);
    expect(result.certificateId).toBe('cert-1');
    expect(issueMock).toHaveBeenCalledTimes(1);
    // Only the Elevate-issued institutional credential is written by a
    // closeout — the external exam credential must NOT be fabricated.
    const learnerInserts = inserts.filter((row) => row.table === 'learner_credentials');
    expect(learnerInserts).toHaveLength(1);
    expect(learnerInserts[0].row.credential_id).toBe('registry-completion');
    expect(learnerInserts[0].row.certifying_body).toBe('elevate');
    const transcript = upserts.find((row) => row.table === 'transcripts');
    expect(transcript?.row.certificate_id).toBe('cert-1');
    expect(transcript?.row.courses_completed).toBe(2);
    expect(result.transcriptId).toBe('transcripts-upserted-1');
  });

  it('is idempotent for the credential row when one already exists', async () => {
    const { db, inserts } = makeFakeDb({
      mappings: [elevateMapping],
      existingLearnerCreds: { 'registry-completion': [{ id: 'already-there' }] },
    });
    const result = await recordCloseoutCredential(db, input);
    expect(result.errors).toEqual([]);
    expect(inserts.filter((row) => row.table === 'learner_credentials')).toHaveLength(0);
    expect(result.learnerCredentialIds).toEqual([]);
  });

  it('surfaces certificate issuance failure in errors instead of throwing', async () => {
    issueMock.mockResolvedValue({ success: false, alreadyIssued: false, error: 'tenant unresolved' });
    const { db } = makeFakeDb({ mappings: [] });
    const result = await recordCloseoutCredential(db, input);
    expect(result.certificateId).toBeNull();
    expect(result.errors.some((e) => e.includes('tenant unresolved'))).toBe(true);
  });
});
