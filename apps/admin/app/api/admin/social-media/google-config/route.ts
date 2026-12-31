import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getDecryptedPlatformSecret } from '@/lib/secrets';
import { getGoogleBusinessOAuthConfig } from '@/lib/social/google-business-oauth-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function adminOrigin(request: NextRequest) {
  const configured = process.env.ADMIN_APP_URL?.trim() || process.env.NEXT_PUBLIC_ADMIN_URL?.trim();
  if (configured) return new URL(configured).origin;
  return process.env.NODE_ENV === 'production' ? 'https://admin.elevateforhumanity.org' : request.nextUrl.origin;
}

export async function GET(request: NextRequest) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const googleConfig = await getGoogleBusinessOAuthConfig();
  const field = async (resolved: { key: string | null; value: string }) => {
    const canonicalValue = resolved.key ? (await getDecryptedPlatformSecret(resolved.key))?.trim() || '' : '';
    return {
      configured: Boolean(resolved.value),
      canonicalConfigured: Boolean(canonicalValue),
      runtimeMatchesCanonical: Boolean(resolved.value && canonicalValue && resolved.value === canonicalValue),
      source: resolved.key,
    };
  };

  const [clientId, clientSecret] = await Promise.all([
    field(googleConfig.clientId),
    field(googleConfig.clientSecret),
  ]);
  const origin = adminOrigin(request);
  const ready = clientId.configured && clientSecret.configured;

  return NextResponse.json({
    provider: 'google_business',
    service: 'admin',
    ready,
    clientId,
    clientSecret,
    callbackUrl: `${origin}/api/auth/google-business/callback`,
    scopes: ['openid', 'email', 'https://www.googleapis.com/auth/business.manage'],
    checkedAt: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
