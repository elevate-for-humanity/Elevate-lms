import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const action = body.action;
  if (!['approve', 'deny', 'under_review'].includes(action)) {
    return NextResponse.json({ error: 'action must be approve, deny, or under_review' }, { status: 400 });
  }
  const reviewNotes = typeof body.reviewNotes === 'string' ? body.reviewNotes : null;
  const db = await requireAdminClient();

  if (action === 'approve') {
    // Canonical atomic provisioning (tenant + status + audit) lives in SQL.
    const { data, error } = await db.rpc('provision_provider', {
      p_application_id: id,
      p_admin_user_id: auth.id,
      p_review_notes: reviewNotes,
    });
    if (error) return NextResponse.json({ error: 'Provisioning failed' }, { status: 500 });
    if (data && data.success === false) {
      return NextResponse.json({ error: data.message ?? 'Cannot approve application' }, { status: data.code === 'NOT_FOUND' ? 404 : 409 });
    }
    return NextResponse.json({ success: true, tenant_id: data?.tenant_id ?? null, idempotent: !!data?.idempotent });
  }

  const { data, error } = await db.from('provider_applications').update({
    status: action === 'deny' ? 'denied' : 'under_review',
    review_notes: reviewNotes,
    reviewed_at: new Date().toISOString(),
  }).eq('id', id).select('id, status').maybeSingle();
  if (error) return NextResponse.json({ error: 'Failed to update application' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  return NextResponse.json({ success: true, data });
}
