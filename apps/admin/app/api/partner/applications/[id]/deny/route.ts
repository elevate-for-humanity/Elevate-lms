import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const { id } = await params;
  const db = await requireAdminClient();
  const body = await request.json().catch(() => ({}));
  const { data, error } = await db.from('partner_applications').update({
    status: 'denied',
    denied_at: new Date().toISOString(),
    denied_by: auth.id,
    denial_reason: typeof body.reason === "string" ? body.reason : null,
  }).eq('id', id).select('*').maybeSingle();
  if (error) return NextResponse.json({ error: 'Failed to update application' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  
  return NextResponse.json({ success: true, data });
}
