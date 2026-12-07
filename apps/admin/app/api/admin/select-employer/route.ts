import { NextRequest, NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Mirrors /api/admin/select-host-shop: the admin side only mints the
// signed handoff; the LMS-side route verifies it and sets the employer
// preview session cookie. Before this route existed there was no way
// anywhere to bind an employer to a portal session (Dec 7, 2026 sweep).
async function createPreview(request: NextRequest, employerId: string) {
  const actor = await apiRequireRoles(request, ['admin', 'super_admin', 'org_admin'], {
    adminOverride: true,
  });
  if (actor.error) return actor.error;
  if (!employerId) return NextResponse.json({ error: 'employer_id is required' }, { status: 400 });

  const db = await requireAdminClient();
  const { data: employer } = await db
    .from('employers')
    .select('id')
    .eq('id', employerId)
    .maybeSingle();
  if (!employer?.id)
    return NextResponse.json({ error: 'Employer record not found' }, { status: 404 });

  const handoff = createPortalPreviewHandoff(actor.id, employer.id);
  return NextResponse.json({
    preview_url: 'https://app.elevateforhumanity.org/api/admin/select-employer',
    preview_handoff: handoff,
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  return createPreview(request, String(body?.employer_id || '').trim());
}

export async function GET(request: NextRequest) {
  return createPreview(request, request.nextUrl.searchParams.get('employer_id')?.trim() || '');
}
