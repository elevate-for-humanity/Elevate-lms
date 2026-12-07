import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { getSelectedRuntimeSecrets } from '@/lib/secrets';
import { hasAnyRole, PERMISSIONS } from '@/lib/rbac/role-matrix';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { XAI_SECRET_KEYS, resolveXAIAPIKey } from '@/lib/ai/xai-config';
import { ANTHROPIC_KEY_ALIASES, getAnthropicAPIKey } from '@/lib/ai/anthropic-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const providerNames = new Set([
  'elevate',
  'xai',
  'anthropic',
  'groq',
  'gemini',
  'google',
  'cloudflare',
  'openai',
  'azure',
  'none',
]);
const cacheHeaders = { 'Cache-Control': 'private, no-store' };
const settingsKeys = [...XAI_SECRET_KEYS, ...ANTHROPIC_KEY_ALIASES] as const;
const legacyKeys = [
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'OPENHANDS_API_KEY',
] as const;

function presence(value?: string) {
  // Preserve the legacy response shape without disclosing credential fragments.
  const set = Boolean(value?.trim());
  return { set, masked: set ? '****' : '' };
}

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  // The setup page needs only the two credential families it displays.
  // Other consumers of the original endpoint retain its complete key inventory.
  const settingsOnly = request.nextUrl.searchParams.get('view') === 'settings';
  const keys = settingsOnly
    ? [...settingsKeys, 'AI_PROVIDER']
    : [...settingsKeys, ...legacyKeys, 'AI_PROVIDER'];
  try {
    const values = await getSelectedRuntimeSecrets(keys, {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      fresh: true, allowInjected: true,
      aliasGroups: settingsOnly ? [XAI_SECRET_KEYS, ANTHROPIC_KEY_ALIASES] : [],
    });
    const reports = {
      XAI_API_KEY: presence(resolveXAIAPIKey(values)),
      ANTHROPIC_API_KEY: presence(getAnthropicAPIKey(values)),
      ...(!settingsOnly && {
        GROK_API_KEY: presence(values.GROK_API_KEY),
        CLAUDE_API_KEY: presence(values.CLAUDE_API_KEY),
        ...Object.fromEntries(legacyKeys.map((key) => [key, presence(values[key])])),
      }),
    };
    const selected = values.AI_PROVIDER?.trim().toLowerCase();
    return NextResponse.json(
      {
        scope: 'admin-runtime',
        canActivate: hasAnyRole(auth.effectiveRoles, PERMISSIONS.manage_platform_settings, { adminOverride: false }),
        activeProvider: selected && providerNames.has(selected) ? selected : null,
        keys: reports,
        checkedAt: new Date().toISOString(),
      },
      { headers: cacheHeaders },
    );
  } catch {
    return NextResponse.json(
      { error: 'Provider credential status is temporarily unavailable.' },
      { status: 503, headers: cacheHeaders },
    );
  }
}
