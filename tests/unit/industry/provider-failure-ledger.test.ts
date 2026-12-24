import { describe, expect, it } from 'vitest';
import { recordProviderFailure } from '@/lib/industry/provider-failure-ledger';

function makeFakeDb(existingAlerts: any[], insertError: any = null) {
  const inserts: any[] = [];
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    gte: () => builder,
    filter: () => builder,
    limit: () => builder,
    insert: (row: any) => {
      inserts.push(row);
      return Promise.resolve({ error: insertError });
    },
    then: (onFulfilled: any, onRejected: any) =>
      Promise.resolve({ data: existingAlerts, error: null }).then(onFulfilled, onRejected),
  };
  return { db: { from: () => builder } as any, inserts };
}

const failure = {
  provider: 'usajobs',
  operation: 'career_match_search',
  error: new Error('USAJobs returned HTTP 401'),
  impact: 'Career matching degraded to the imported government feed for this learner.',
  userId: 'user-1',
};

describe('recordProviderFailure', () => {
  it('writes one admin_alerts row when no recent alert exists', async () => {
    const { db, inserts } = makeFakeDb([]);
    await recordProviderFailure(db, failure);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].alert_type).toBe('provider_failure');
    expect(inserts[0].severity).toBe('warning');
    expect(inserts[0].message).toContain('HTTP 401');
    expect(inserts[0].metadata.provider).toBe('usajobs');
    expect(inserts[0].metadata.user_id).toBe('user-1');
  });

  it('dedupes within the window — a hot failure path cannot flood the ledger', async () => {
    const { db, inserts } = makeFakeDb([{ id: 'recent-alert' }]);
    await recordProviderFailure(db, failure);
    expect(inserts).toHaveLength(0);
  });

  it('never throws, even when the ledger write itself fails', async () => {
    const { db } = makeFakeDb([], new Error('db down'));
    await expect(recordProviderFailure(db, failure)).resolves.toBeUndefined();
  });
});
