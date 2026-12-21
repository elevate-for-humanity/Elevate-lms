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
  
  const { data, error } = await db.from('partner_applications').update({
    status: 'approved',
    approved_at: new Date().toISOString(),
    approved_by: auth.id,
    
  }).eq('id', id).select('*').maybeSingle();
  if (error) return NextResponse.json({ error: 'Failed to update application' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  const { data: existingPartner } = await db.from("partners").select("id").eq("email", data.email).maybeSingle();
  if (!existingPartner) {
    await db.from("partners").insert({ email: data.email, name: data.organization_name, contact_name: data.contact_name, status: "active", partner_application_id: id });
  }
  return NextResponse.json({ success: true, data });
}
