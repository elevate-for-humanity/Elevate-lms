import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { hasAnyRole, PERMISSIONS } from '@/lib/rbac/role-matrix';
import { forbidden } from '@/lib/api/responses';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { getSelectedRuntimeSecrets, refreshSecrets } from '@/lib/secrets';
import { resetProviders } from '@/lib/ai/ai-service';
import { resolveXAIAPIKey, XAI_SECRET_KEYS } from '@/lib/ai/xai-config';
import { ANTHROPIC_KEY_ALIASES, getAnthropicAPIKey } from '@/lib/ai/anthropic-config';
import { requireAdminClient } from '@/lib/supabase/admin';
import { saveGoogleRuntimeConfiguration } from '@/lib/google/runtime-configuration';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function failure(status: number, code: string, error: string, upstreamStatus?: number) {
  return NextResponse.json(
    {
      valid: code === 'credential_rejected' ? false : null,
      code,
      error,
      ...(upstreamStatus ? { upstreamStatus } : {}),
    },
    { status },
  );
}

export async function POST(request: NextRequest) {
  // Bound authentication and parsing separately from the two action quotas.
  const ingressLimit = await applyRateLimit(request, 'api', undefined, 'ai-provider-connection');
  if (ingressLimit) return ingressLimit;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const provider = typeof body?.provider === 'string' ? body.provider.trim().toLowerCase() : '';
  const action = body?.action === undefined ? 'test' : body.action;
  if (provider !== 'xai' && provider !== 'anthropic')
    return safeError('provider must be xai or anthropic', 400);
  if (action !== 'test' && action !== 'activate')
    return safeError('action must be test or activate', 400);

  if (action === 'activate' &&
      !hasAnyRole(auth.effectiveRoles, PERMISSIONS.manage_platform_settings, { adminOverride: false }))
    return forbidden();

  const rateLimited = action === 'test'
    ? await applyRateLimit(request, 'strict', undefined, 'ai-provider-connection')
    : await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const timeout = AbortSignal.timeout(20_000);
  const signal = AbortSignal.any([timeout, request.signal]);
  const key = provider === 'xai' ? 'XAI_API_KEY' : 'ANTHROPIC_API_KEY';
  let secret: string;
  try {
    const aliases = provider === 'xai' ? XAI_SECRET_KEYS : ANTHROPIC_KEY_ALIASES;
    const values = await getSelectedRuntimeSecrets([...aliases], { signal, fresh: true, aliasGroups: [aliases], allowInjected: action === 'test' });
    secret = provider === 'xai' ? resolveXAIAPIKey(values) : getAnthropicAPIKey(values);
    if (!secret)
      return failure(409, 'credential_missing', `No ${provider} credential is configured.`);
  } catch {
    return failure(
      503,
      'credential_read_unavailable',
      'Credential configuration could not be read.',
    );
  }
  try {
    const headers: HeadersInit =
      provider === 'xai'
        ? { Authorization: `Bearer ${secret}` }
        : { 'x-api-key': secret, 'anthropic-version': '2023-06-01' };
    const endpoint =
      provider === 'xai'
        ? 'https://api.x.ai/v1/models'
        : 'https://api.anthropic.com/v1/models?limit=1';
    const response = await fetch(endpoint, {
      headers,
      cache: 'no-store',
      redirect: 'manual',
      signal,
    });
    if (response.status === 401)
      return failure(422, 'credential_rejected', 'The provider rejected the credential.', 401);
    if (response.status === 403)
      return failure(422, 'access_denied', 'The provider denied access to its model catalog.', 403);
    if (!response.ok)
      return failure(
        502,
        'provider_unavailable',
        'The provider could not verify catalog access.',
        response.status,
      );
    const catalog = await response.json();
    if (!Array.isArray(catalog?.data))
      return failure(
        502,
        'invalid_provider_response',
        'The provider returned an unexpected catalog response.',
      );
  } catch {
    if (timeout.aborted)
      return failure(504, 'provider_timeout', 'The provider connection check timed out.');
    return failure(
      502,
      'provider_unavailable',
      'The provider connection check could not complete.',
    );
  }

  const validated = {
    success: true,
    provider,
    key,
    action,
    valid: true,
    checkedAt: new Date().toISOString(),
  };
  if (action === 'test') return NextResponse.json(validated);

  try {
    const db = await requireAdminClient();
    const synced = await saveGoogleRuntimeConfiguration('admin', [
      { key, value: secret },
      { key: 'AI_PROVIDER', value: provider },
    ]);
    // Commit the intended selection only after the serving revision is verified.
    const { error } = await db.rpc('set_platform_secret', {
      p_key: 'AI_PROVIDER',
      p_value: provider,
    });
    if (error)
      return NextResponse.json(
        {
          ...validated,
          success: false,
          code: 'activation_reconciliation_required',
          error:
            'Cloud Run accepted the update, but the platform provider selection could not be verified.',
        },
        { status: 503 },
      );
    await refreshSecrets();
    resetProviders();
    return NextResponse.json({
      ...validated,
      active: true,
      google: { synchronized: true, revision: synced.revision },
    });
  } catch {
    return safeInternalError(
      new Error('PROVIDER_ACTIVATION_UNVERIFIED'),
      'AI provider activation failed',
      'Credential verified, but provider activation could not be verified.',
    );
  }
}
