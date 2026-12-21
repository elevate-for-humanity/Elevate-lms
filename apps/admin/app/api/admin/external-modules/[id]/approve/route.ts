import { isBlockedExternalTraining } from '@/lib/curriculum/external-training-policy.mjs';
import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const admin = await apiRequireAdmin(req);
  if (admin.error) return admin.error;

  const { id } = await params;
  if (!id) return safeError('Missing module ID', 400);

  const db = await requireAdminClient();

  const { data: existing, error: fetchError } = await db
    .from('external_modules')
    .select('id, approval_status, provider, title, description, external_url')
    .eq('id', id)
    .maybeSingle();

  if (fetchError) return safeInternalError(fetchError, 'Failed to fetch external module');
  if (!existing) return safeError('External module not found', 404);
  if (isBlockedExternalTraining(existing)) return safeError('Training provider is not permitted', 422);
  if (existing.approval_status === 'approved') return safeError('Module already approved', 409);

  const { error: updateError } = await db
    .from('external_modules')
    .update({
      approval_status: 'approved',
      approved_at: new Date().toISOString(),
      approved_by: admin.id,
    })
    .eq('id', id);

  if (updateError) return safeInternalError(updateError, 'Failed to approve external module');

  logger.info('[admin/external-modules/approve]', { moduleId: id, approvedBy: admin.id });

  await logAdminAudit({
    action: AdminAction.EXTERNAL_MODULE_APPROVAL_REVIEWED,
    actorId: admin.id,
    entityType: 'external_modules',
    entityId: id,
    metadata: { decision: 'approved' },
  });

  return NextResponse.json({ success: true });
}
