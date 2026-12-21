import { describe, it, expect } from 'vitest';
import {
  buildExpertOverview,
  expertReturnStage,
  w2CountFromReturnJson,
  EXPERT_STALE_DAYS,
} from '@/lib/tax-software/expert-overview';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

describe('expertReturnStage', () => {
  it('places a draft return at intake', () => {
    expect(expertReturnStage({ status: 'draft', w2Count: 0 })).toBe('intake');
  });
  it('treats an in-progress return with no W-2 as collecting documents', () => {
    expect(expertReturnStage({ status: 'in_progress', w2Count: 0 })).toBe('collecting_documents');
  });
  it('treats an in-progress return with a W-2 as in preparation', () => {
    expect(expertReturnStage({ status: 'in_progress', w2Count: 2 })).toBe('in_preparation');
  });
  it('maps review and completed statuses directly', () => {
    expect(expertReturnStage({ status: 'in_review', w2Count: 1 })).toBe('in_review');
    expect(expertReturnStage({ status: 'completed', w2Count: 1 })).toBe('completed');
  });
  it('keeps an unrecognized status in the other bucket instead of relabeling it', () => {
    expect(expertReturnStage({ status: 'transmitted', w2Count: 1 })).toBe('other');
  });
});

describe('w2CountFromReturnJson', () => {
  it('counts saved W-2 worksheets', () => {
    expect(
      w2CountFromReturnJson({ officeWorksheet: { w2: [{ employerName: 'A' }, { employerName: 'B' }] } }),
    ).toBe(2);
  });
  it('returns zero for missing or malformed worksheets', () => {
    expect(w2CountFromReturnJson(null)).toBe(0);
    expect(w2CountFromReturnJson({})).toBe(0);
    expect(w2CountFromReturnJson({ officeWorksheet: { w2: 'nope' } })).toBe(0);
    expect(w2CountFromReturnJson('junk')).toBe(0);
  });
});

describe('buildExpertOverview', () => {
  const clients = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }, { id: 'c4' }];

  it('counts every return in exactly one stage', () => {
    const overview = buildExpertOverview(
      [
        { id: 'r1', client_id: 'c1', status: 'in_progress', updated_at: daysAgo(0), w2Count: 0 },
        { id: 'r2', client_id: 'c2', status: 'in_progress', updated_at: daysAgo(1), w2Count: 1 },
        { id: 'r3', client_id: 'c3', status: 'in_review', updated_at: daysAgo(2), w2Count: 1 },
      ],
      clients,
      NOW,
    );
    expect(overview.stageCounts.collecting_documents).toBe(1);
    expect(overview.stageCounts.in_preparation).toBe(1);
    expect(overview.stageCounts.in_review).toBe(1);
    expect(overview.totals).toEqual({ clients: 4, returns: 3, needsAttention: 3 });
  });

  it('flags missing documents, the review queue, and clients without a return', () => {
    const overview = buildExpertOverview(
      [
        { id: 'r1', client_id: 'c1', status: 'in_progress', updated_at: daysAgo(0), w2Count: 0 },
        { id: 'r3', client_id: 'c3', status: 'in_review', updated_at: daysAgo(0), w2Count: 1 },
      ],
      clients,
      NOW,
    );
    const reasons = overview.attention.map((a) => a.reason).sort();
    expect(reasons).toEqual(['no_documents_yet', 'no_return_started', 'no_return_started', 'waiting_review']);
    const noStart = overview.attention.find((a) => a.clientId === 'c4');
    expect(noStart?.returnId).toBeNull();
  });

  it('flags a non-completed return as stale only after the idle threshold', () => {
    const fresh = buildExpertOverview(
      [{ id: 'r1', client_id: 'c1', status: 'in_progress', updated_at: daysAgo(EXPERT_STALE_DAYS - 1), w2Count: 1 }],
      clients,
      NOW,
    );
    expect(fresh.attention.filter((a) => a.reason === 'stale')).toHaveLength(0);

    const stale = buildExpertOverview(
      [{ id: 'r1', client_id: 'c1', status: 'in_progress', updated_at: daysAgo(EXPERT_STALE_DAYS + 3), w2Count: 1 }],
      clients,
      NOW,
    );
    const staleItems = stale.attention.filter((a) => a.reason === 'stale');
    expect(staleItems).toHaveLength(1);
    expect(staleItems[0].detail).toContain(`${EXPERT_STALE_DAYS + 3} days`);
  });

  it('never flags a completed return as stale', () => {
    const overview = buildExpertOverview(
      [{ id: 'r1', client_id: 'c1', status: 'completed', updated_at: daysAgo(90), w2Count: 1 }],
      clients,
      NOW,
    );
    expect(overview.attention.filter((a) => a.reason === 'stale')).toHaveLength(0);
    expect(overview.stageCounts.completed).toBe(1);
  });
});
