// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  holderHasSignedMou,
  holderMouCountersigned,
  loadHolderMouSignatures,
  saveHolderCountersignature,
} from '@/lib/program-holder/mou-signatures';
import {
  ACHIEVE_HOLDER_ID,
  achieveCnaAgreements,
  achieveDocumentVersion,
} from '@/lib/program-holder/achieve-cna-agreements';
import { selectProgramCardEnrollments } from '@/lib/learner/onboarding-enrollment';
import {
  creditedHoursTotal,
  roundHours,
  verifiedTransferHours,
} from '@/lib/apprenticeship/hours-summary';
import { loadHolderCareerFeed } from '@/lib/program-holder/career-feed';

const holder = {
  id: 'holder',
  user_id: 'user',
  mou_holder_name: 'Example signer',
  mou_holder_signed_at: '2026-12-03T12:00:00Z',
};
const acceptance = { id: 'receipt', user_id: 'user', document_version: '3.0-holder' };
function fixtureDb(records: unknown[]) {
  const calls: Array<[string, ...unknown[]]> = [];
  const result = { data: records, error: null };
  const db = {
    from(table: string) {
      calls.push(['from', table]);
      const q: any = {
        then: (done: (value: unknown) => unknown) =>
          Promise.resolve(table === 'mou_signatures' ? { data: [], error: null } : result).then(
            done,
          ),
      };
      for (const method of ['select', 'update', 'in', 'is', 'eq', 'not', 'maybeSingle']) {
        q[method] = (...args: unknown[]) => {
          calls.push([method, ...args]);
          return q;
        };
      }
      return q;
    },
  };
  return { db: db as any, calls };
}

describe('agreement evidence', () => {
  it('does not present a user-created acceptance as a signed holder agreement', async () => {
    const { db, calls } = fixtureDb([acceptance]);
    expect(
      (await loadHolderMouSignatures(db, [{ ...holder, mou_holder_signed_at: null }])).data,
    ).toEqual([]);
    expect(calls).not.toContainEqual(['from', 'license_agreement_acceptances']);
  });
  it('retains historical holder signatures without attributing unconfirmed versions', async () => {
    const { db } = fixtureDb([acceptance]);
    expect((await loadHolderMouSignatures(db, [holder])).data).toEqual([
      expect.objectContaining({
        signer_name: holder.mou_holder_name,
        signed_at: holder.mou_holder_signed_at,
        mou_version: null,
      }),
    ]);
  });
  it.each([
    ['receipt', 'user', '3.0-holder', true],
    ['other', 'user', '3.0-holder', false],
    ['receipt', 'other', '3.0-holder', false],
    ['receipt', 'user', '3.0-other', false],
  ])(
    'ties acceptance %s, account %s and version %s to the protected receipt',
    async (id, user_id, version, matches) => {
      const receipt = {
        acceptance_id: 'receipt',
        version: '3.0-holder',
        signed_at: holder.mou_holder_signed_at,
      };
      const { db } = fixtureDb([{ id, user_id, document_version: version }]);
      const { data } = await loadHolderMouSignatures(db, [
        { ...holder, features: { program_holder_mou_receipt: receipt } },
      ]);
      expect(data).toHaveLength(1);
      expect(data[0].mou_version).toBe(matches ? '3.0-holder' : null);
    },
  );
  it('requires the currently authorized CNA packet for its holder', () => {
    expect(holderHasSignedMou({ ...holder, id: ACHIEVE_HOLDER_ID })).toBe(false);
  });
  it('separates a prior admin timestamp from a replacement holder agreement', () => {
    expect(
      holderMouCountersigned({
        ...holder,
        mou_status: 'signed',
        mou_admin_signed_at: '2026-12-02T12:00:00Z',
      }),
    ).toBe(false);
    expect(
      holderMouCountersigned({
        ...holder,
        id: ACHIEVE_HOLDER_ID,
        mou_status: 'fully_executed',
        mou_admin_signed_at: '2026-12-05T12:00:00Z',
      }),
    ).toBe(false);
  });
  it('requires a matching protected countersignature for the current signed revision', () => {
    const revision = 'acb0d361-12df-4ff6-8bee-fe9082fe2988';
    const features: Record<string, any> = {
      achieve_cna_current_revision_id: revision,
      achieve_cna_agreements: {
        mou: 'MOU',
        nda: 'NDA',
        program_scope: 'CNA',
        incorporated_terms: 'Terms',
        approval_reference: 'Approval',
        schedule_a: {
          collecting_party: 'School',
          disbursement_method: 'Invoice',
          invoice_evidence: 'Attendance',
          invoice_due_dates: 'Monthly',
          payment_timing: 'Monthly',
          refund_allocation: 'Prorated',
        },
      },
    };
    const version = achieveDocumentVersion('mou', achieveCnaAgreements(features)!.digest, revision);
    features.achieve_cna_signed_mou = {
      acceptance_id: 'new',
      revision_id: revision,
      version,
      signed_at: holder.mou_holder_signed_at,
    };
    const row = {
      ...holder,
      id: ACHIEVE_HOLDER_ID,
      features,
      mou_status: 'signed',
      mou_admin_signed_at: '2026-12-02T12:00:00Z',
    };
    expect(holderHasSignedMou(row)).toBe(true);
    expect(holderMouCountersigned(row)).toBe(false);
    features.program_holder_mou_countersignatures = {
      [version]: { acceptance_id: 'old', signed_at: row.mou_admin_signed_at },
    };
    expect(holderMouCountersigned(row)).toBe(false);
    features.program_holder_mou_countersignatures[version] = {
      acceptance_id: 'new',
      signed_at: '2026-12-04T12:00:00Z',
    };
    expect(holderMouCountersigned(row)).toBe(true);
  });
  it.each(['fully_executed', 'countersigned'])(
    'protects the completed %s record on retry',
    async (status) => {
      const { db, calls } = fixtureDb([]);
      const row = { ...holder, mou_status: status, mou_admin_signed_at: null, updated_at: null };
      expect(holderMouCountersigned(row)).toBe(true);
      await saveHolderCountersignature(db, row);
      expect(calls).toHaveLength(0);
    },
  );
  it('does not countersign an unsigned holder', async () => {
    const { db, calls } = fixtureDb([]);
    await saveHolderCountersignature(db, {
      ...holder,
      mou_holder_signed_at: null,
      mou_status: 'signed',
      mou_admin_signed_at: null,
      updated_at: null,
    });
    expect(calls).toHaveLength(0);
  });
  it('guards a new countersign against concurrent holder or admin changes and preserves the holder date', async () => {
    const { db, calls } = fixtureDb([]);
    await saveHolderCountersignature(db, {
      ...holder,
      mou_status: 'signed',
      mou_admin_signed_at: null,
      updated_at: 'version-time',
    });
    expect(calls).toContainEqual(['eq', 'mou_holder_signed_at', holder.mou_holder_signed_at]);
    expect(calls).toContainEqual(['is', 'mou_admin_signed_at', null]);
    expect(calls).toContainEqual(['eq', 'updated_at', 'version-time']);
    const update = calls.find(([method]) => method === 'update')?.[1];
    expect(update).toMatchObject({ mou_signed: true, mou_status: 'fully_executed' });
    expect(update).not.toHaveProperty('mou_signed_at');
    expect(update).not.toHaveProperty('mou_holder_signed_at');
  });
});

describe('learner and holder summaries', () => {
  it('displays only verified transfer credit, independently of fractional OJL rounding', () => {
    expect(creditedHoursTotal({ approvedOjlHours: 0.125 })).toBe(0.13);
    expect(roundHours(verifiedTransferHours(0, true))).toBe(0);
    expect(verifiedTransferHours(2, false)).toBe(0);
    expect(verifiedTransferHours(-2, true)).toBe(0);
    expect(roundHours(verifiedTransferHours(1.375, true))).toBe(1.38);
  });
  it('selects a current enrollment deterministically across slug-only and program-ID rows', () => {
    const base = { program_id: 'book', program_slug: 'bookkeeping' };
    const rows = [
      { ...base, id: 'older', status: 'withdrawn', enrolled_at: '2026-12-07' },
      { ...base, id: 'b', status: 'active', enrolled_at: '2026-11-02' },
      { ...base, id: 'a', program_id: null, status: 'enrolled', enrolled_at: '2026-11-02' },
    ];
    expect(selectProgramCardEnrollments(rows).map((row) => row.id)).toEqual(['a']);
    expect(selectProgramCardEnrollments(rows.reverse()).map((row) => row.id)).toEqual(['a']);
  });
  it('looks beyond the first page for relevant jobs and limits each section independently', async () => {
    const unrelated = Array.from({ length: 100 }, (_, i) => ({ title: 'General office ' + i }));
    const jobs = [
      ...unrelated,
      ...Array.from({ length: 15 }, (_, i) => ({ title: 'Heating technician ' + i })),
    ];
    const read = vi.fn(async (offset: number, size: number) => jobs.slice(offset, offset + size));
    const feed = await loadHolderCareerFeed([{ title: 'Heating technician' }], read);
    expect(read.mock.calls).toEqual([
      [0, 100],
      [100, 100],
    ]);
    expect(feed.matching).toHaveLength(12);
    expect(feed.other).toEqual(unrelated.slice(0, 12));
  });
});
