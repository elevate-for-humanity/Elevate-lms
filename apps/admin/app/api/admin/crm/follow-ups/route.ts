import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  await requireAdmin();

  try {
    const body = await request.json();
    const supabase = await createClient();
    const verifiedSession2 = await getVerifiedUser(supabase);
    if (verifiedSession2.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession2.user;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { data: roleProfile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (!roleProfile || !['admin', 'staff'].includes(roleProfile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { data, error } = await supabase
      .from('crm_follow_ups')
      .insert({
        contact_id: body.contact_id || null,
        assigned_to: user.id,
        title: body.title,
        description: body.description || null,
        due_date: body.due_date || null,
        priority: body.priority || 'normal',
        follow_up_type: body.follow_up_type || 'call',
        notes: body.notes || null,
      })
      .select()
      .maybeSingle();

    if (error) throw error;

    await logAdminAudit({
      action: AdminAction.CRM_FOLLOWUP_CREATED,
      actorId: user.id,
      entityType: 'crm_follow_ups',
      entityId: data.id,
      metadata: { contact_id: body.contact_id },
      req: request,
    });

    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    logger.error('CRM follow-up creation failed', error as Error);
    return NextResponse.json({ error: 'Failed to create follow-up' }, { status: 500 });
  }
}

async function _PATCH(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  await requireAdmin();

  try {
    const { id, status } = await request.json();
    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

    const supabase = await createClient();
    const updates: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    if (status === 'completed') updates.completed_at = new Date().toISOString();

    const { error } = await supabase.from('crm_follow_ups').update(updates).eq('id', id);
    if (error) throw error;

    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    if (user) {
      await logAdminAudit({
        action: AdminAction.CRM_FOLLOWUP_UPDATED,
        actorId: user.id,
        entityType: 'crm_follow_ups',
        entityId: id,
        metadata: { new_status: status },
        req: request,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('CRM follow-up update failed', error as Error);
    return NextResponse.json({ error: 'Failed to update follow-up' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/admin/crm/follow-ups', _POST);
export const PATCH = withApiAudit('/api/admin/crm/follow-ups', _PATCH);
