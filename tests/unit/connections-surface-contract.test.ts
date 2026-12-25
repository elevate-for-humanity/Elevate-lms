/**
 * Connected-account surface contract: pins the wiring so the feature
 * cannot silently regress into the old shape — an integrations page
 * whose "connections" were env-var guesses. The registry is the only
 * source of connection state; the migration must never grow a token
 * column; every route stays behind the Dev Studio guard.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

describe('connected accounts — migration contract', () => {
  const sql = read('supabase/migrations/20261223130000_connected_accounts.sql');

  it('creates the registry with secret key NAMES and no token columns', () => {
    expect(sql).toContain('create table if not exists public.user_external_connections');
    expect(sql).toContain('secret_key text not null');
    expect(sql).toContain('refresh_secret_key text');
    expect(sql).not.toMatch(/access_token|refresh_token\s+text|token_value/);
    expect(sql).toContain('references auth.users(id)');
    expect(sql).toContain('references public.tenants(id)');
  });

  it('enables RLS with an owner-read policy and ships the vault delete companion', () => {
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('auth.uid() = user_id');
    expect(sql).toContain('create or replace function public.delete_platform_secret');
    expect(sql).toContain('grant execute on function public.delete_platform_secret(text) to service_role');
  });

  it('keeps one live connection per user + provider + external account', () => {
    expect(sql).toContain('where status <> \'revoked\'');
  });
});

describe('connected accounts — surface wiring contract', () => {
  it('the integrations page renders registry state through the panel', () => {
    const page = read('apps/admin/app/integrations/page.tsx');
    expect(page).toContain("from '@/lib/connections/service'");
    expect(page).toContain('listConnectionSurface');
    expect(page).toContain('ConnectedAccountsPanel');
  });

  it('every connection route is behind the Dev Studio guard', () => {
    const base = 'apps/admin/app/api/admin/dev-studio/connections';
    for (const rel of [
      `${base}/route.ts`,
      `${base}/[provider]/start/route.ts`,
      `${base}/[provider]/callback/route.ts`,
      `${base}/by-id/[connectionId]/route.ts`,
    ]) {
      expect(read(rel)).toContain('apiRequireDevStudio');
    }
  });

  it('no connection route derives an OAuth callback or return from the request origin', () => {
    for (const rel of [
      'apps/admin/app/api/admin/dev-studio/connections/[provider]/start/route.ts',
      'apps/admin/app/api/admin/dev-studio/connections/[provider]/callback/route.ts',
      'apps/marketing/app/api/apps/invicta/connections/[provider]/start/route.ts',
      'apps/marketing/app/api/apps/invicta/connections/[provider]/callback/route.ts',
    ]) {
      expect(read(rel), rel).not.toContain('request.nextUrl.origin');
    }
    const redirect = read('lib/connections/redirect.ts');
    expect(redirect).toContain('PUBLIC_SITE_ORIGIN');
    expect(redirect).toContain('ADMIN_ORIGIN_URL');
  });

  it('the callback verifies state before completing and never puts tokens in URLs', () => {
    const callback = read('apps/admin/app/api/admin/dev-studio/connections/[provider]/callback/route.ts');
    expect(callback).toContain('completeConnection');
    expect(callback).not.toMatch(/access_token|refresh_token/);
    const service = read('lib/connections/service.ts');
    const verifyAt = service.indexOf('verifyConnectionState');
    const exchangeAt = service.indexOf('exchangeCode(');
    expect(verifyAt).toBeGreaterThan(-1);
    expect(exchangeAt).toBeGreaterThan(verifyAt);
  });

  it('each provider defines a separate customer-surface credential pair', () => {
    const providers = read('lib/connections/providers.ts');
    for (const key of [
      'INVICTA_GITHUB_OAUTH_CLIENT_ID',
      'INVICTA_GITHUB_OAUTH_CLIENT_SECRET',
      'INVICTA_SUPABASE_OAUTH_CLIENT_ID',
      'INVICTA_SUPABASE_OAUTH_CLIENT_SECRET',
    ]) {
      expect(providers).toContain(key);
    }
  });

  it('the service resolves credentials and configured state per surface', () => {
    const service = read('lib/connections/service.ts');
    expect(service).toContain('getProviderClientConfigForSurface');
    expect(service).toContain('isProviderConfiguredForSurface');
    expect(service).toContain('connectionSurface(input.callbackPath)');
  });

  it('the customer account and disconnect routes read the customer surface', () => {
    expect(read('apps/marketing/app/api/apps/invicta/account/route.ts')).toContain(
      "listConnectionSurface(user.id, 'customer')",
    );
    expect(
      read('apps/marketing/app/api/apps/invicta/connections/[provider]/disconnect/route.ts'),
    ).toContain("listConnectionSurface(user.id, 'customer')");
  });

  it('the Environment Manager exposes the customer-surface pairs', () => {
    const envManager = read('apps/admin/app/integrations/env-manager/EnvManagerClient.tsx');
    for (const key of [
      'INVICTA_GITHUB_OAUTH_CLIENT_ID',
      'INVICTA_GITHUB_OAUTH_CLIENT_SECRET',
      'INVICTA_SUPABASE_OAUTH_CLIENT_ID',
      'INVICTA_SUPABASE_OAUTH_CLIENT_SECRET',
    ]) {
      expect(envManager).toContain(key);
    }
  });

  it('the registry source never writes a token value into a row payload', () => {
    const registry = read('lib/connections/registry.ts');
    expect(registry).not.toMatch(/access_token|refresh_token:/);
    expect(registry).toContain('secret_key: secretKey');
  });
});
