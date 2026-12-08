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
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
  const options = { signal, fresh: true, allowInjected: true };
  try {
    let reports: Record<string, ReturnType<typeof presence>>;
    let selected: string | undefined;
    let selectionReadable = true;
    if (settingsOnly) {
      // A failed Vault read makes its credential family unknown. Other families
      // can still be tested with their own fresh authoritative read.
      const [xai, anthropic, selection] = await Promise.allSettled([
        getSelectedRuntimeSecrets([...XAI_SECRET_KEYS], { ...options, aliasGroups: [XAI_SECRET_KEYS] }),
        getSelectedRuntimeSecrets([...ANTHROPIC_KEY_ALIASES], { ...options, aliasGroups: [ANTHROPIC_KEY_ALIASES] }),
        getSelectedRuntimeSecrets(['AI_PROVIDER'], options),
      ]);
      if (xai.status === 'rejected' && anthropic.status === 'rejected') {
        return NextResponse.json({ error: 'Provider credential status is temporarily unavailable.' }, { status: 503, headers: cacheHeaders });
      }
      reports = {};
      if (xai.status === 'fulfilled') reports.XAI_API_KEY = presence(resolveXAIAPIKey(xai.value));
      if (anthropic.status === 'fulfilled') reports.ANTHROPIC_API_KEY = presence(getAnthropicAPIKey(anthropic.value));
      selectionReadable = selection.status === 'fulfilled';
      selected = selection.status === 'fulfilled' ? selection.value.AI_PROVIDER : undefined;
    } else {
      const values = await getSelectedRuntimeSecrets([...settingsKeys, ...legacyKeys, 'AI_PROVIDER'], options);
      reports = {
        XAI_API_KEY: presence(resolveXAIAPIKey(values)),
        ANTHROPIC_API_KEY: presence(getAnthropicAPIKey(values)),
        GROK_API_KEY: presence(values.GROK_API_KEY),
        CLAUDE_API_KEY: presence(values.CLAUDE_API_KEY),
        ...Object.fromEntries(legacyKeys.map((key) => [key, presence(values[key])])),
      };
      selected = values.AI_PROVIDER;
    }
    selected = selected?.trim().toLowerCase();
    return NextResponse.json(
      {
        scope: 'admin-runtime',
        canActivate: selectionReadable && hasAnyRole(auth.effectiveRoles, PERMISSIONS.manage_platform_settings, { adminOverride: false }),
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
