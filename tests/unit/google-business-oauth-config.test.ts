import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSecret = vi.hoisted(() => vi.fn());
vi.mock('@/lib/secrets', () => ({ getSecret }));
import { getGoogleBusinessOAuthConfig } from '@/lib/social/google-business-oauth-config';

describe('Google Business runtime configuration resolution', () => {
  beforeEach(() => { getSecret.mockReset(); });
  it('prefers the dedicated Google Business client over the shared Google client', async () => {
    getSecret.mockImplementation(async (key: string) => ({
      GOOGLE_BUSINESS_CLIENT_ID: 'gbp-app',
      GOOGLE_CLIENT_ID: 'shared-app',
      GOOGLE_BUSINESS_CLIENT_SECRET: 'gbp-secret',
      GOOGLE_CLIENT_SECRET: 'shared-secret',
    }[key]));
    const config = await getGoogleBusinessOAuthConfig();
    expect(config.clientId).toEqual({ key: 'GOOGLE_BUSINESS_CLIENT_ID', value: 'gbp-app' });
    expect(config.clientSecret).toEqual({ key: 'GOOGLE_BUSINESS_CLIENT_SECRET', value: 'gbp-secret' });
  });
  it('falls back to the shared Google client when no dedicated client is saved', async () => {
    getSecret.mockImplementation(async (key: string) => ({
      GOOGLE_CLIENT_ID: 'shared-app',
      GOOGLE_CLIENT_SECRET: 'shared-secret',
    }[key]));
    const config = await getGoogleBusinessOAuthConfig();
    expect(config.clientId).toEqual({ key: 'GOOGLE_CLIENT_ID', value: 'shared-app' });
    expect(config.clientSecret).toEqual({ key: 'GOOGLE_CLIENT_SECRET', value: 'shared-secret' });
  });
  it('reports a missing credential without inventing one', async () => {
    getSecret.mockResolvedValue(undefined);
    const config = await getGoogleBusinessOAuthConfig();
    expect(config.clientId).toEqual({ key: null, value: '' });
    expect(config.clientSecret).toEqual({ key: null, value: '' });
  });
});
