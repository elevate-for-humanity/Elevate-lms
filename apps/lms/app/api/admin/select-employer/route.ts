import { NextRequest, NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { EMPLOYER_PREVIEW_ROLES, readEmployerPreviewActor } from '@/lib/admin/employer-preview-authority';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  createPortalPreviewHandoff,
  readPortalPreviewHandoffTarget,
  verifyPortalPreviewHandoff,
} from '@/lib/admin/portal-preview-handoff';
import { EMPLOYER_PREVIEW_SESSION_COOKIE } from '@/lib/admin/employer-preview';
import { clearHostShopPreviewCookies, clearUserPreviewCookies, clearWorkforcePreviewCookies } from '@/lib/admin/preview-cookie-cleanup';
import { canonicalPreviewUrl } from '@/lib/admin/preview-origin';
import { LMS_HOST } from '@/lib/routing/portal-map';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// LMS side of the employer preview binding, mirroring
// /api/admin/select-host-shop: verify the admin-minted handoff (or an
// independently authenticated admin session), bind the selected
// employer to this browser session for one hour, and enter the portal.
// Before this route existed the Employer portal redirected every admin
// back to the admin directory — it could not be entered at all.
async function selectEmployer(request: NextRequest, postedHandoff = '') {
  const handoffToken = postedHandoff || request.nextUrl.searchParams.get('handoff')?.trim() || '';
  const handoff = verifyPortalPreviewHandoff(handoffToken);
  const actor = handoff
    ? null
    : await apiRequireRoles(request, EMPLOYER_PREVIEW_ROLES, { adminOverride: false });
  if (actor?.error) return actor.error;

  const authenticatedAdminTarget =
    !handoff && actor ? readPortalPreviewHandoffTarget(handoffToken) : null;

  const requestedEmployerId = request.nextUrl.searchParams.get('employer_id')?.trim();
  const employerId = handoff?.targetId || authenticatedAdminTarget || requestedEmployerId || '';
  if (!employerId) {
    return NextResponse.json({ error: 'employer_id is required' }, { status: 400 });
  }

  const db = await requireAdminClient();
  if (handoff) {
    let handoffActor;
    try {
      handoffActor = await readEmployerPreviewActor(db, handoff.actorId);
    } catch {
      return NextResponse.json({ error: 'Employer preview authority could not be checked.' }, { status: 503 });
    }
    if (!handoffActor) {
      return NextResponse.json({ error: 'Invalid Employer handoff' }, { status: 403 });
    }
  }

  const { data: employer, error: employerError } = await db
    .from('employers')
    .select('id')
    .eq('id', employerId)
    .maybeSingle();
  if (employerError) {
    return NextResponse.json({ error: 'Employer records could not be checked. Retry later.' }, { status: 503 });
  }
  if (!employer?.id) {
    return NextResponse.json({ error: 'Employer record not found' }, { status: 404 });
  }

  const previewActorId = handoff?.actorId || actor?.id || '';
  const response = NextResponse.redirect(new URL('/employer/dashboard', LMS_HOST), 303);
  if (previewActorId) {
    response.cookies.set(
      EMPLOYER_PREVIEW_SESSION_COOKIE,
      createPortalPreviewHandoff(previewActorId, employer.id, 60 * 60 * 1000),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60,
      },
    );
  }
  // One portal preview at a time: a new employer selection supersedes
  // any shop or user preview bound to this browser.
  clearUserPreviewCookies(response);
  clearHostShopPreviewCookies(response);
  clearWorkforcePreviewCookies(response);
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
  return selectEmployer(request, handoffToken);
}

export async function GET(request: NextRequest) {
  const canonical = canonicalPreviewUrl(request);
  if (canonical) return NextResponse.redirect(canonical, 307);
  return selectEmployer(request);
}
