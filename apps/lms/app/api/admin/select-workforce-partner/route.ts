import { NextRequest, NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  createPortalPreviewHandoff,
  readPortalPreviewHandoffTarget,
  verifyPortalPreviewHandoff,
} from '@/lib/admin/portal-preview-handoff';
import { WORKFORCE_PREVIEW_SESSION_COOKIE } from '@/lib/admin/workforce-preview';
import {
  clearHostShopPreviewCookies,
  clearUserPreviewCookies,
  clearEmployerPreviewCookies,
} from '@/lib/admin/preview-cookie-cleanup';
import { canonicalPreviewUrl } from '@/lib/admin/preview-origin';
import { LMS_HOST } from '@/lib/routing/portal-map';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// LMS side of the workforce-partner preview binding, mirroring
// /api/admin/select-employer: verify the admin-minted handoff (or an
// independently authenticated admin session), bind the selected partner
// to this browser session for one hour, and enter the portal scoped to
// that partner's referrals.
async function selectWorkforcePartner(request: NextRequest, postedHandoff = '') {
  const handoffToken = postedHandoff || request.nextUrl.searchParams.get('handoff')?.trim() || '';
  const handoff = verifyPortalPreviewHandoff(handoffToken);
  const actor = handoff
    ? null
    : await apiRequireRoles(request, ['admin', 'super_admin'], { adminOverride: true });
  if (actor?.error) return actor.error;

  const authenticatedAdminTarget =
    !handoff && actor ? readPortalPreviewHandoffTarget(handoffToken) : null;

  const requestedPartnerId = request.nextUrl.searchParams.get('partner_id')?.trim();
  const partnerId = handoff?.targetId || authenticatedAdminTarget || requestedPartnerId || '';
  if (!partnerId) {
    return NextResponse.json({ error: 'partner_id is required' }, { status: 400 });
  }

  const db = await requireAdminClient();
  if (handoff) {
    const { data: handoffActor } = await db
      .from('profiles')
      .select('id,role')
      .eq('id', handoff.actorId)
      .maybeSingle();
    if (!handoffActor?.id || !['admin', 'super_admin'].includes(String(handoffActor.role || ''))) {
      return NextResponse.json({ error: 'Invalid workforce partner handoff' }, { status: 403 });
    }
  }

  const { data: partner, error: partnerError } = await db
    .from('workforce_partners')
    .select('id')
    .eq('id', partnerId)
    .eq('is_active', true)
    .maybeSingle();
  if (partnerError) {
    return NextResponse.json({ error: 'Workforce partner records could not be checked. Retry later.' }, { status: 503 });
  }
  if (!partner?.id) {
    return NextResponse.json({ error: 'Workforce partner record not found' }, { status: 404 });
  }

  const previewActorId = handoff?.actorId || actor?.id || '';
  const response = NextResponse.redirect(new URL('/workforce/dashboard', LMS_HOST), 303);
  if (previewActorId) {
    response.cookies.set(
      WORKFORCE_PREVIEW_SESSION_COOKIE,
      createPortalPreviewHandoff(previewActorId, partner.id, 60 * 60 * 1000),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60,
      },
    );
  }
  // One portal preview at a time: a new partner selection supersedes any
  // employer, shop, or user preview bound to this browser.
  clearUserPreviewCookies(response);
  clearHostShopPreviewCookies(response);
  clearEmployerPreviewCookies(response);
  return response;
}

export async function POST(request: NextRequest) {
  const canonical = canonicalPreviewUrl(request);
  if (canonical) return NextResponse.redirect(canonical, 307);
  const contentType = request.headers.get('content-type') || '';
  const handoffToken = contentType.includes('application/json')
    ? String((await request.json().catch(() => null))?.handoff || '').trim()
    : String((await request.formData().catch(() => null))?.get('handoff') || '').trim();
  if (!handoffToken) return NextResponse.json({ error: 'handoff is required' }, { status: 400 });
  return selectWorkforcePartner(request, handoffToken);
}

export async function GET(request: NextRequest) {
  const canonical = canonicalPreviewUrl(request);
  if (canonical) return NextResponse.redirect(canonical, 307);
  return selectWorkforcePartner(request);
}
