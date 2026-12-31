/**
 * Admin Environment Manager API. Credentials are encrypted in platform_secrets.
 * Runtime credentials are bound and verified through Google Secret Manager.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createPrivateKey } from 'node:crypto';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireRoles } from '@/lib/admin/guards';
import { PERMISSIONS } from '@/lib/rbac/role-matrix';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeDbError } from '@/lib/api/safe-error';
import { logger } from '@/lib/logger';
import { refreshSecrets } from '@/lib/secrets';
import { saveGoogleRuntimeConfiguration, validateRuntimeEntries, GoogleConfigurationError } from '@/lib/google/runtime-configuration';
import { validateGoogleCalendarUpdates } from '@/lib/google/calendar-settings';
import googlePolicy from '@/config/google-runtime-policy.json';
import { isElevateMediaRuntimeKey, validateElevateMediaUpdates } from '@/lib/google/elevate-media-settings';
import { validateCloudflareUpdates } from '@/lib/google/cloudflare-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SECRET_PATTERNS = [
  /key$/i, /secret$/i, /token$/i, /password$/i, /pass$/i, /api_key/i,
  /private/i, /auth/i, /sid$/i, /dsn$/i, /salt$/i, /encryption/i, /webhook/i,
];

function isSecret(key: string): boolean {
  return key.startsWith('IRS_') || key.startsWith('AGENT_MEMORY_') || key === 'ELEVATE_MEDIA_ACCESS_KEY_ID' ||
    key === 'GITHUB_APP_ID' || key === 'GITHUB_APP_INSTALLATION_ID' ||
    // OAuth client pairs are read by the connection flows from the vault
    // (platform_secrets, scope 'runtime') — never from plaintext
    // platform_settings. The *_CLIENT_ID half matches no secret pattern
    // below, so classify the whole pair explicitly, exactly like the
    // GitHub OAuth pair the Supabase pair follows.
    /_OAUTH_CLIENT_(ID|SECRET)$/.test(key) ||
    // Same rule for the Google OAuth pairs, whose names do not carry the
    // _OAUTH_CLIENT_ marker: the Google Business Profile flow and the shared
    // Google sign-in client resolve both halves from the vault.
    /^GOOGLE_(BUSINESS_)?CLIENT_(ID|SECRET)$/.test(key) ||
    // The Indeed employer account identity (and any future Indeed
    // credential keys) resolves from the vault only: the Jobs surface
    // reads INDEED_EMPLOYER_EMAIL through getSecret, so the whole
    // INDEED_ family is classified as vault-held here — the email half
    // matches no secret pattern below and would otherwise be written
    // to plaintext platform_settings, which the resolver never reads.
    key.startsWith('INDEED_') ||
    SECRET_PATTERNS.some((pattern) => pattern.test(key));
}

function maskValue(key: string, value: string): string {
  if (!isSecret(key)) return value;
  if (value.length <= 8) return '••••••••';
  return `••••••••${value.slice(-4)}`;
}

function isAllowedKey(key: string): boolean {
  return /^[A-Z][A-Z0-9_]*$/.test(key);
}

async function auditWrite(userId: string, action: 'upsert' | 'delete', keys: string[]) {
  try {
    const db = await requireAdminClient();
    await db.from('audit_logs').insert({
      user_id: userId,
      action: `env_vars.${action}`,
      resource_type: 'platform_settings',
      resource_id: keys.join(','),
      metadata: { keys, count: keys.length, source: 'admin-env-manager' },
      created_at: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('[admin/env-vars] audit write failed', error);
  }
}

export async function GET(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'strict');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireRoles(req, PERMISSIONS.manage_platform_settings, { adminOverride: false });
  if (auth.error) return auth.error;
  const db = await requireAdminClient();
  const [{ data, error }, { data: secrets, error: secretError }] = await Promise.all([
    db.from('platform_settings').select('key, value, updated_at').order('key'),
    db.from('platform_secrets').select('key, updated_at').order('key'),
  ]);
  if (error) return safeDbError(error, 'Failed to load settings');
  if (secretError) return safeDbError(secretError, 'Failed to load encrypted secrets');
  return NextResponse.json({
    settings: [
      ...(data ?? []).map((row) => ({
        key: row.key, value: maskValue(row.key, row.value ?? ''),
        is_secret: isSecret(row.key), updated_at: row.updated_at,
      })),
      ...(secrets ?? []).map((row) => ({
        key: row.key, value: '••••••••', is_secret: true, updated_at: row.updated_at,
      })),
    ],
    secretWritePolicy: 'encrypted-platform-secrets',
  });
}

export async function POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'strict');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireRoles(req, PERMISSIONS.manage_platform_settings, { adminOverride: false });
  if (auth.error) return auth.error;

  let body: { entries?: { key?: string; value?: string }[] } | null;
  try {
    body = await req.json();
  } catch {
    return safeError('Invalid JSON', 400);
  }
  if (!body || !Array.isArray(body.entries) || body.entries.length === 0) {
    return safeError('entries array required', 400);
  }
  if (body.entries.length > 50) return safeError('Maximum 50 entries per request', 400);
  const seen = new Set<string>();
  for (const entry of body.entries) {
    if (!entry || typeof entry.key !== 'string' || typeof entry.value !== 'string') {
      return safeError('Each entry must have a string key and value', 400);
    }
    const key = entry.key.trim();
    if (!isAllowedKey(key)) return safeError('Invalid key format', 400);
    if (seen.has(key)) return safeError('Duplicate settings are not allowed', 400);
    seen.add(key);
    // Distinguish a GitHub App RSA signing key from a PAT or OAuth secret.
    // Validate in memory, never return or log the entered key material.
    if (key === 'GITHUB_APP_PRIVATE_KEY') {
      try {
        const parsed = createPrivateKey(entry.value.replace(/\\n/g, '\n'));
        if (parsed.asymmetricKeyType !== 'rsa') throw new Error('RSA required');
      } catch {
        return safeError('GitHub App private key must be a valid RSA PEM private key', 400);
      }
    }
    if ((key === 'GITHUB_APP_ID' || key === 'GITHUB_APP_INSTALLATION_ID') &&
        !/^[1-9][0-9]*$/.test(entry.value.trim())) {
      return safeError('GitHub App and installation IDs must be positive integers', 400);
    }
    if ((key.startsWith('ELEVATE_MEDIA_') || key.startsWith('NEXT_PUBLIC_ELEVATE_MEDIA_')) &&
        !isElevateMediaRuntimeKey(key)) {
      return safeError('Unsupported Elevate Media setting; credentials must be server-only', 400);
    }
  }
  const entries = body.entries.map((entry) => ({ key: entry.key!.trim(), value: entry.value! }));
  const mediaUpdates = Object.fromEntries(
    entries.filter((entry) => isElevateMediaRuntimeKey(entry.key)).map(({ key, value }) => [key, value]),
  );
  try {
    validateElevateMediaUpdates(mediaUpdates);
    validateGoogleCalendarUpdates(entries);
    validateCloudflareUpdates(entries);
  } catch (error) {
    return safeError(error instanceof Error ? error.message : 'Invalid Elevate Media settings', 400);
  }
  // A runtime key belongs to EVERY component whose policy lists it, not just
  // Admin. The QuickBooks webhook verifier, for example, is listed for admin,
  // lms, marketing, and store, but the health check and webhook that consume
  // it run on marketing/store — syncing Admin alone left those services
  // permanently unconfigured no matter how often the value was saved here.
  // Group the entries per component so each listed service is provisioned.
  const runtimeGroups = (Object.keys(googlePolicy.components) as Array<keyof typeof googlePolicy.components>)
    .map((component) => ({
      component,
      group: entries.filter((entry) => googlePolicy.components[component].keys.includes(entry.key)),
    }))
    .filter(({ group }) => group.length > 0);
  try {
    for (const { component, group } of runtimeGroups) validateRuntimeEntries(component, group);
    if (entries.some(entry => entry.key.startsWith('AGENT_MEMORY_') && !googlePolicy.components.admin.keys.includes(entry.key))) {
      return safeError('Unsupported agent memory runtime key', 400);
    }
  } catch { return safeError('Invalid or unsupported Google runtime settings', 400); }
  const settingRows = entries.filter((entry) => !isSecret(entry.key)).map((entry) => ({
    ...entry, updated_at: new Date().toISOString(), updated_by: auth.id,
  }));
  const secretEntries = entries.filter((entry) => isSecret(entry.key));
  const db = await requireAdminClient();
  if (settingRows.length) {
    const { error } = await db.from('platform_settings').upsert(settingRows, { onConflict: 'key' });
    if (error) return safeDbError(error, 'Failed to save settings');
  }
  if (secretEntries.length) {
    for (const entry of secretEntries) {
      const { error } = await db.rpc('set_platform_secret', {
        p_key: entry.key, p_value: entry.value,
        p_description: `Updated through Admin Environment Manager by ${auth.id}`,
        p_category: 'integrations',
      });
      if (error) return safeDbError(error, `Failed to save encrypted secret ${entry.key}`);
    }
    await refreshSecrets();
  }
  const keys = entries.map((entry) => entry.key);
  // Persistence must remain auditable even when the external sync fails.
  await auditWrite(auth.id, 'upsert', keys);

  // Sync every component group the policy assigns these keys to. A failure on
  // one service must not hide the outcome of the others, and the response
  // must not claim verification for services that were never provisioned.
  const verified = [];
  const failedServices: Array<{ component: string; error: string }> = [];
  for (const { component, group } of runtimeGroups) {
    try {
      verified.push(await saveGoogleRuntimeConfiguration(component, group));
    } catch (error) {
      failedServices.push({
        component,
        error: error instanceof GoogleConfigurationError ? error.message : 'Google runtime synchronization failed',
      });
    }
  }
  if (failedServices.length) {
    return NextResponse.json({ error: 'Google runtime synchronization failed for one or more services',
      settingsSaved: true, saved: keys.length, runtimeSynced: false, configurationVerified: false,
      verifiedServices: verified.map(result => ({ component: result.component, revision: result.revision })),
      failedServices,
    }, { status: 503 });
  }
  return NextResponse.json({ saved: keys.length, encrypted: secretEntries.length,
    runtimeSync: verified.length ? 'google-secret-manager' : 'not-requested',
    runtimeSynced: verified.length > 0, configurationVerified: verified.length > 0,
    verifiedServices: verified, bucketConnectionTested: false,
    message: verified.length ? 'Settings saved and verified on Google Cloud. Bucket access and video playback were not tested.' : 'Settings saved successfully.' });
}

export async function DELETE(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'strict');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireRoles(req, PERMISSIONS.manage_platform_settings, { adminOverride: false });
  if (auth.error) return auth.error;
  const key = new URL(req.url).searchParams.get('key')?.trim();
  if (!key) return safeError('key query param required', 400);
  if (!isAllowedKey(key)) return safeError(`Invalid key format: ${key}`, 400);
  if (isSecret(key) || isElevateMediaRuntimeKey(key)) {
    return safeError('Runtime-backed settings must be removed from both the owning runtime and saved settings.', 400);
  }
  const db = await requireAdminClient();
  const { error } = await db.from('platform_settings').delete().eq('key', key);
  if (error) return safeDbError(error, 'Failed to delete setting');
  await auditWrite(auth.id, 'delete', [key]);
  return NextResponse.json({ deleted: key });
}
