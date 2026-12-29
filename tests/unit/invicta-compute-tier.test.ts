// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { InvictaAccess } from '@/lib/invicta/access';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/apps/sync-subscription', () => ({
  appSubscriptionUpgradeUrl: (slug: string, reason: string) => `/apps/${slug}/upgrade?reason=${reason}`,
}));
vi.mock('@/lib/invicta/access', () => ({
  getInvictaAccess: vi.fn(),
}));

import { invictaComputeGateForAccess } from '@/lib/invicta/compute-tier';

function access(overrides: Partial<InvictaAccess>): InvictaAccess {
  return {
    allowed: true,
    isAdmin: false,
    plan: 'invicta-trial',
    status: 'trial',
    upgradeUrl: '/apps/invicta/upgrade',
    ...overrides,
  } as InvictaAccess;
}

describe('Invicta subscription compute gate (owner rule, Dec 28, 2026)', () => {
  it('routes a trial account to the CPU tier only, with generation closed', () => {
    const gate = invictaComputeGateForAccess(access({ plan: 'invicta-trial', status: 'trial' }));
    expect(gate.tier).toBe('cpu');
    expect(gate.gpuEligible).toBe(false);
    expect(gate.mediaGenerationAllowed).toBe(false);
  });

  it('routes free / no-plan standing to the CPU tier only', () => {
    const gate = invictaComputeGateForAccess(
      access({ plan: '', status: 'none', allowed: false, reason: 'subscription_required' }),
    );
    expect(gate.tier).toBe('cpu');
    expect(gate.mediaGenerationAllowed).toBe(false);
  });

  it('routes pay-as-you-go credit standing to the CPU tier only — credits are not a subscription', () => {
    const gate = invictaComputeGateForAccess(access({ plan: 'invicta-credits', status: 'credits' }));
    expect(gate.tier).toBe('cpu');
    expect(gate.gpuEligible).toBe(false);
    expect(gate.mediaGenerationAllowed).toBe(false);
  });

  it.each(['invicta-personal', 'invicta-pro', 'invicta-business'])(
    'routes an ACTIVE paid plan (%s) to the GPU tier with generation open',
    (plan) => {
      const gate = invictaComputeGateForAccess(access({ plan, status: 'active' }));
      expect(gate.tier).toBe('gpu');
      expect(gate.gpuEligible).toBe(true);
      expect(gate.mediaGenerationAllowed).toBe(true);
    },
  );

  it('keeps a paid plan that is not active (past due / cancelled) on the CPU tier', () => {
    for (const status of ['past_due', 'cancelled', 'inactive']) {
      const gate = invictaComputeGateForAccess(access({ plan: 'invicta-pro', status }));
      expect(gate.tier).toBe('cpu');
      expect(gate.mediaGenerationAllowed).toBe(false);
    }
  });

  it('treats an unknown plan slug on active standing as standard, not GPU', () => {
    const gate = invictaComputeGateForAccess(access({ plan: 'invicta-enterprise-pilot', status: 'active' }));
    expect(gate.tier).toBe('cpu');
    expect(gate.gpuEligible).toBe(false);
  });

  it('keeps platform admins on the GPU tier — they operate the platform itself', () => {
    const gate = invictaComputeGateForAccess(access({ plan: 'enterprise', status: 'active', isAdmin: true }));
    expect(gate.tier).toBe('gpu');
    expect(gate.mediaGenerationAllowed).toBe(true);
  });

  it('always carries an upgrade door for the gated standing', () => {
    const gate = invictaComputeGateForAccess(access({ plan: 'invicta-trial', status: 'trial', upgradeUrl: undefined }));
    expect(gate.upgradeUrl).toContain('invicta');
  });
});
