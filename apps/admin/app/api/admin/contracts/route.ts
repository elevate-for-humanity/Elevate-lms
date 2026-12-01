import { NextRequest, NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Server-only contract storage is never exposed by granting browser SELECT. */
export async function GET(request: NextRequest) {
  const auth = await apiRequireRoles(request, ['admin', 'staff']);
  if (auth.error) return auth.error;
  const db = hasAnyRole(auth.effectiveRoles, ['admin', 'super_admin'], { adminOverride: false })
    ? await requireAdminClient()
    : await createClient();
  const { data, error } = await db.from('contract_templates')
    .select('id,title,agency_name,source_type,file_name,file_type,file_size,status,created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return NextResponse.json({ error: 'Contract templates could not load.' }, { status: 503 });
  return NextResponse.json({ contracts: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } });
}
