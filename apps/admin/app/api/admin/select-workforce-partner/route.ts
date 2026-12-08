import { NextRequest, NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Mirrors /api/admin/select-employer: the admin side only mints the signed
// handoff; the LMS-side route verifies it and sets the workforce preview
// session cookie. Before this route existed there was no workforce-partner
// record and no way to open the Workforce portal scoped to a partner
// (Dec 7, 2026 sweep).
async function createPreview(request: NextRequest, partnerId: string) {
  const actor = await apiRequireRoles(request, ['admin', 'super_admin', 'org_admin'], {
    adminOverride: true,
  });
  if (actor.error) return actor.error;
  if (!partnerId) return NextResponse.json({ error: 'partner_id is required' }, { status: 400 });

  const db = await requireAdminClient();
  const { data: partner } = await db
    .from('workforce_partners')
    .select('id')
    .eq('id', partnerId)
    .eq('is_active', true)
    .maybeSingle();
  if (!partner?.id)
    return NextResponse.json({ error: 'Workforce partner record not found' }, { status: 404 });

  const handoff = createPortalPreviewHandoff(actor.id, partner.id);
  return NextResponse.json({
    preview_url: 'https://app.elevateforhumanity.org/api/admin/select-workforce-partner',
    preview_handoff: handoff,
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  return createPreview(request, String(body?.partner_id || '').trim());
}

export async function GET(request: NextRequest) {
  return createPreview(request, request.nextUrl.searchParams.get('partner_id')?.trim() || '');
}
