/**
 * POST /api/admin/partners/[id]/upload-link
 *
 * Returns the partner's document-upload link
 * (https://www.elevateforhumanity.org/partner-upload/<token>), minting the
 * partner's dedicated upload_token on first use. The token is per-partner
 * and never rotates once minted, so a link already sent stays valid.
 * Mirrors the credential_share_links pattern behind /c/[token].
 */

import { randomBytes } from 'node:crypto';

import { NextRequest, NextResponse } from 'next/server';

import { apiRequireAdmin } from '@/lib/admin/guards';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import { requireAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return safeError('Invalid partner id', 400);

  const db = await requireAdminClient();
  const { data: partner, error } = await db
    .from('partners')
    .select('id, upload_token')
    .eq('id', id)
    .maybeSingle();

  if (error) return safeInternalError(error, 'Failed to load partner');
  if (!partner) return safeError('Partner not found', 404);

  let token = (partner.upload_token as string | null) ?? null;
  if (!token) {
    token = randomBytes(32).toString('base64url');
    const { error: updateError } = await db
      .from('partners')
      .update({ upload_token: token })
      .eq('id', id);
    if (updateError) return safeInternalError(updateError, 'Failed to create upload link');
  }

  return NextResponse.json({ url: `${PUBLIC_SITE_ORIGIN}/partner-upload/${token}` });
}
