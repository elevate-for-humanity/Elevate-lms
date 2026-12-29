import { describe, expect, it, vi } from 'vitest';
import {
  approvePaidInference,
  executePaidInference,
  paidArtifactFingerprint,
} from '@/lib/ai/paid-inference-gateway';
import { requirePaidInferenceContext } from '@/lib/ai/paid-inference-context';

function lifecycleDb() {
  const rpc = vi.fn(async (name: string) => ({
    data:
      name === 'approve_paid_inference_v1' ||
      name === 'claim_paid_inference_dispatch_v1' ||
      name === 'finish_paid_inference_v2',
    error: null,
  }));
  return { db: { rpc }, rpc };
}

describe('paid inference gateway', () => {
  it('canonicalizes nested fingerprints without collapsing distinct prompts', () => {
    expect(paidArtifactFingerprint({ request: { script: 'same', voice: { id: 'one' } } })).toBe(
      paidArtifactFingerprint({ request: { voice: { id: 'one' }, script: 'same' } }),
    );
    expect(
      paidArtifactFingerprint({ request: { script: 'first', voice: { id: 'one' } } }),
    ).not.toBe(paidArtifactFingerprint({ request: { script: 'second', voice: { id: 'one' } } }));
  });

  it.each(['cache_hit', 'duplicate', 'paused', 'budget_exceeded', 'approval_required'] as const)(
    'makes zero provider calls for %s',
    async (decision) => {
      const dispatch = vi.fn();
      const { db, rpc } = lifecycleDb();
      expect(
        (
          await executePaidInference({
            db: db as never,
            authorize: async () => ({ decision, requestId: null }),
            dispatch,
          })
        ).decision,
      ).toBe(decision);
      expect(dispatch).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it.each(['refused_unattached', 'quota_exceeded'] as const)(
    'refuses internal usage before authorization or dispatch: %s',
    async (reason) => {
      const insert = vi.fn(async () => ({ error: null }));
      const query = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(async () => ({
          data: { daily_call_cap: 1, daily_cost_cap_micros: 1000 },
          error: null,
        })),
        in: vi.fn(async () => ({ data: [{ cost_micros: 0 }], error: null })),
        insert,
      };
      const db = { from: vi.fn(() => query), rpc: vi.fn() };
      const authorize = vi.fn();
      const dispatch = vi.fn();
      const result = await executePaidInference({
        db: db as never,
        authorize,
        dispatch,
        internalUse: {
          actorId: 'actor-test',
          operation: 'test',
          workObject: reason === 'quota_exceeded' ? { kind: 'job', id: 'job-test' } : null,
        },
      });
      expect(result.decision).toBe(reason === 'quota_exceeded' ? 'budget_exceeded' : 'invalid_request');
      expect(insert).toHaveBeenCalledWith(expect.objectContaining({ decision: reason }));
      expect(authorize).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      expect(db.rpc).not.toHaveBeenCalled();
    },
  );

  it('records dispatch and completion around one approved provider call', async () => {
    const dispatch = vi.fn(async () => requirePaidInferenceContext('test-provider'));
    const { db, rpc } = lifecycleDb();
    const result = await executePaidInference({
      db: db as never,
      authorize: async () => ({ decision: 'approved', requestId: 'request-1' }),
      dispatch,
    });
    expect(result.value).toBe('request-1');
    expect(result.requestId).toBe('request-1');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith('request-1');
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0]?.[0]).toBe('claim_paid_inference_dispatch_v1');
    expect(rpc.mock.calls[1]?.[0]).toBe('finish_paid_inference_v2');
  });

  it('fails closed when a provider is called outside an approved request', () => {
    expect(() => requirePaidInferenceContext('test-provider')).toThrow(
      'PAID_INFERENCE_AUTHORIZATION_REQUIRED:test-provider',
    );
  });

  it('records a terminal failure when provider dispatch throws', async () => {
    const { db, rpc } = lifecycleDb();
    await expect(
      executePaidInference({
        db: db as never,
        authorize: async () => ({ decision: 'approved', requestId: 'request-1' }),
        dispatch: async () => {
          throw new Error('provider unavailable');
        },
      }),
    ).rejects.toThrow('provider unavailable');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('marks a timed-out dispatch uncertain so it must be reconciled before repurchase', async () => {
    const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => ({
      data: name === 'claim_paid_inference_dispatch_v1' || name === 'finish_paid_inference_v2',
      error: null,
      args,
    }));
    await expect(
      executePaidInference({
        db: { rpc } as never,
        authorize: async () => ({ decision: 'approved', requestId: 'request-timeout' }),
        dispatch: async () => {
          throw Object.assign(new Error('Provider request timed out'), { code: 'ETIMEDOUT' });
        },
      }),
    ).rejects.toThrow('timed out');
    expect(rpc.mock.calls[1]?.[1]).toMatchObject({
      p_request_id: 'request-timeout',
      p_status: 'uncertain',
      p_error_category: 'reconciliation_required',
    });
  });

  it('approves exactly one durable request without dispatching it', async () => {
    const { db, rpc } = lifecycleDb();
    await expect(approvePaidInference(db as never, 'request-1', 'admin-1')).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('approve_paid_inference_v1', {
      p_request_id: 'request-1',
      p_approved_by: 'admin-1',
    });
  });
});
