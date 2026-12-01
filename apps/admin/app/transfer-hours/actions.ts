'use server';

import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { revalidatePath } from 'next/cache';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';

async function reviewTransferRequest(requestId: string, decision: 'approved' | 'denied', hoursApproved?: number, notes?: string) {
  const { user } = await requireRole(['admin']);
  const db = await requireAdminClient();
  if (!requestId) throw new Error('Transfer hours request is required');
  if (decision === 'approved' && (!Number.isFinite(hoursApproved) || (hoursApproved ?? 0) <= 0)) {
    throw new Error('Approved hours must be a positive finite number');
  }
  const { data: record, error: fetchError } = await db
    .from('transfer_hour_requests')
    .select('id, status, hours_requested')
    .eq('id', requestId)
    .maybeSingle();
  if (fetchError || !record) throw new Error('Transfer hours request could not load');
  if (!['pending', 'needs_review'].includes(record.status)) {
    throw new Error(`Cannot review a request with status: ${record.status}`);
  }
  if (decision === 'approved' && Number(hoursApproved) > Number(record.hours_requested)) {
    throw new Error('Approved hours cannot exceed the requested hours');
  }
  const { data: updated, error } = await db
    .from('transfer_hour_requests')
    .update({
      status: decision,
      ...(decision === 'approved' ? { hours_approved: hoursApproved } : {}),
      reviewer_id: user.id,
      reviewed_at: new Date().toISOString(),
      reviewer_notes: notes ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', requestId)
    .eq('status', record.status)
    .select('id');
  if (error) throw new Error('Transfer hours review could not be saved');
  if (updated?.length !== 1) throw new Error('Transfer hours request changed; refresh before reviewing');

  await logAdminAudit({
    action: AdminAction.HOURS_TRANSFER_PROCESSED,
    actorId: user.id,
    entityType: 'transfer_hour_requests',
    entityId: requestId,
    metadata: { decision, ...(decision === 'approved' ? { hours_approved: hoursApproved } : {}) },
  });
  revalidatePath('/transfer-hours');
}

export async function approveTransferHours(requestId: string, hoursApproved: number, notes?: string) {
  await reviewTransferRequest(requestId, 'approved', hoursApproved, notes);
}

export async function denyTransferHours(requestId: string, notes?: string) {
  await reviewTransferRequest(requestId, 'denied', undefined, notes);
}
