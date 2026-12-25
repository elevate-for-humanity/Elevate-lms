/**
 * Per-surface OAuth credentials: each connect surface owns a registered
 * provider app (one app = one callback), so the customer Invicta flows
 * resolve the INVICTA_* pair and the Dev Studio flows resolve the
 * platform pair. The customer surface prefers its own pair and falls
 * back — whole pairs only, never mixed — to the platform pair until the
 * customer apps are registered; the configured flag never falls back.
 */
import { describe, expect, it } from 'vitest';
import {
  getProviderClientConfigForSurface,
  isProviderConfiguredForSurface,
  type SecretGetter,
} from '@/lib/connections/oauth';
import { connectionSurface } from '@/lib/connections/redirect';
import { ConnectionError } from '@/lib/connections/types';

function getter(store: Record<string, string>): SecretGetter {
  return async (key: string) => store[key];
}

const PLATFORM = {
  GITHUB_OAUTH_CLIENT_ID: 'platform-github-id',
  GITHUB_OAUTH_CLIENT_SECRET: 'platform-github-secret',
  SUPABASE_OAUTH_CLIENT_ID: 'platform-supabase-id',
  SUPABASE_OAUTH_CLIENT_SECRET: 'platform-supabase-secret',
};

const CUSTOMER = {
  INVICTA_GITHUB_OAUTH_CLIENT_ID: 'customer-github-id',
  INVICTA_GITHUB_OAUTH_CLIENT_SECRET: 'customer-github-secret',
  INVICTA_SUPABASE_OAUTH_CLIENT_ID: 'customer-supabase-id',
  INVICTA_SUPABASE_OAUTH_CLIENT_SECRET: 'customer-supabase-secret',
};

describe('connectionSurface', () => {
  it('selects the customer surface from the Invicta callback paths', () => {
    expect(connectionSurface('/api/apps/invicta/connections/github/callback')).toBe('customer');
    expect(connectionSurface('/api/apps/invicta/connections/supabase/callback')).toBe('customer');
  });

  it('selects the admin surface for Dev Studio paths and the default', () => {
    expect(connectionSurface('/api/admin/dev-studio/connections/github/callback')).toBe('admin');
    expect(connectionSurface(undefined)).toBe('admin');
  });
});

describe('getProviderClientConfigForSurface', () => {
  it('resolves the customer pair for the customer surface when it is entered', async () => {
    const config = await getProviderClientConfigForSurface(
      'github',
      'customer',
      getter({ ...PLATFORM, ...CUSTOMER }),
    );
    expect(config).toEqual({ clientId: 'customer-github-id', clientSecret: 'customer-github-secret' });
  });

  it('resolves the customer Supabase pair for the customer surface', async () => {
    const config = await getProviderClientConfigForSurface(
      'supabase',
      'customer',
      getter({ ...PLATFORM, ...CUSTOMER }),
    );
    expect(config).toEqual({ clientId: 'customer-supabase-id', clientSecret: 'customer-supabase-secret' });
  });

  it('falls back to the whole platform pair until the customer pair is entered', async () => {
    const config = await getProviderClientConfigForSurface('github', 'customer', getter({ ...PLATFORM }));
    expect(config).toEqual({ clientId: 'platform-github-id', clientSecret: 'platform-github-secret' });
  });

  it('never mixes halves: a half-entered customer pair still falls back whole', async () => {
    const config = await getProviderClientConfigForSurface(
      'github',
      'customer',
      getter({ ...PLATFORM, INVICTA_GITHUB_OAUTH_CLIENT_ID: 'customer-github-id' }),
    );
    expect(config).toEqual({ clientId: 'platform-github-id', clientSecret: 'platform-github-secret' });
  });

  it('the admin surface never reads the customer keys', async () => {
    await expect(
      getProviderClientConfigForSurface('github', 'admin', getter({ ...CUSTOMER })),
    ).rejects.toBeInstanceOf(ConnectionError);
    const config = await getProviderClientConfigForSurface(
      'supabase',
      'admin',
      getter({ ...PLATFORM, ...CUSTOMER }),
    );
    expect(config).toEqual({ clientId: 'platform-supabase-id', clientSecret: 'platform-supabase-secret' });
  });

  it('fails closed when no pair exists for the surface', async () => {
    await expect(
      getProviderClientConfigForSurface('github', 'customer', getter({})),
    ).rejects.toMatchObject({ code: 'CONNECTION_PROVIDER_NOT_CONFIGURED' });
  });
});

describe('isProviderConfiguredForSurface', () => {
  it('the customer surface is configured only by the customer pair', async () => {
    await expect(
      isProviderConfiguredForSurface('github', 'customer', getter({ ...PLATFORM, ...CUSTOMER })),
    ).resolves.toBe(true);
    await expect(
      isProviderConfiguredForSurface('github', 'customer', getter({ ...PLATFORM })),
    ).resolves.toBe(false);
    await expect(
      isProviderConfiguredForSurface(
        'supabase',
        'customer',
        getter({ ...CUSTOMER, INVICTA_SUPABASE_OAUTH_CLIENT_SECRET: '' }),
      ),
    ).resolves.toBe(false);
  });

  it('the admin surface is configured only by the platform pair', async () => {
    await expect(
      isProviderConfiguredForSurface('supabase', 'admin', getter({ ...PLATFORM })),
    ).resolves.toBe(true);
    await expect(
      isProviderConfiguredForSurface('supabase', 'admin', getter({ ...CUSTOMER })),
    ).resolves.toBe(false);
  });
});
