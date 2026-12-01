import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { v5 as uuidv5 } from 'uuid';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireRoles } from '@/lib/admin/guards';
import { hasAnyRole } from '@/lib/rbac/role-matrix';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

export const dynamic = 'force-dynamic';
const inputSchema = z.object({ intakeId: z.string().uuid(), scriptId: z.string().uuid(), acknowledged: z.boolean() });

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;
    const auth = await apiRequireRoles(request, ['admin', 'staff']);
    if (auth.error) return auth.error;
    if (!auth.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    let raw: unknown;
    try { raw = await request.json(); }
    catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: 'Valid intakeId, scriptId and acknowledgment are required' }, { status: 400 });
    const { intakeId, scriptId, acknowledged } = parsed.data;
    // Platform admins use the authorized server boundary; scoped staff retain RLS.
    const db = hasAnyRole(auth.effectiveRoles, ['super_admin', 'admin'], { adminOverride: false })
      ? await requireAdminClient() : await createClient();
    const { data: existing, error: readError } = await db.from('script_acknowledgments')
      .select('id').eq('intake_id', intakeId).eq('script_id', scriptId).eq('user_id', auth.user.id).maybeSingle();
    if (readError) throw new Error('Acknowledgment identity could not be verified');
    // Deterministic identity prevents repeated submissions from creating duplicates.
    const id = existing?.id ?? uuidv5(`${intakeId}:${scriptId}:${auth.user.id}`, uuidv5.URL);
    const expectedStatus = acknowledged ? 'acknowledged' : 'withdrawn';
    const { data, error } = await db.from('script_acknowledgments').upsert({
      id, intake_id: intakeId, script_id: scriptId, user_id: auth.user.id,
      status: expectedStatus, acknowledged_at: acknowledged ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' }).select('id,status,acknowledged_at').single();
    if (error || !data || data.id !== id || data.status !== expectedStatus || (acknowledged && !data.acknowledged_at)) {
      throw new Error('Acknowledgment persistence could not be confirmed');
    }
    return NextResponse.json({ success: true, id: data.id, acknowledged, message: 'Script acknowledgment recorded' });
  } catch (error) {
    logger.error('Acknowledgment error:', error);
    return NextResponse.json({ success: false, error: 'Script acknowledgment could not be recorded' }, { status: 503 });
  }
}
export const POST = withApiAudit('/api/admin/script-acknowledgment', _POST);
