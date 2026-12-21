import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { auditLog } from '@/lib/auditLog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mutations for Admin pages that previously rendered dead/disabled buttons
 * (shell audit 2026-12-12, A2/A3). One guarded endpoint, explicit action
 * allowlist, every write audit-logged. No action trusts a client-supplied
 * table or column name.
 */
const DEAL_STAGES = ['Discovery', 'Proposal', 'Negotiation', 'Closed Won'];
const DELEGATE_ROLES = ['delegate', 'viewer', 'editor'];

function str(v: unknown, max = 500): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const action = str(body.action, 80);
  const db = await requireAdminClient();
  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const done = async (data: Record<string, unknown> = {}) => {
    await auditLog({
      actor_user_id: auth.id,
      action: 'UPDATE',
      entity: 'user',
      metadata: { shell_action: action, ...data },
    }).catch(() => undefined);
    return NextResponse.json({ success: true, ...data });
  };

  switch (action) {
    case 'workforce-case-create': {
      const subject = str(body.subject);
      if (!subject) return fail('Subject is required');
      const priority = ['low', 'medium', 'high'].includes(body.priority) ? body.priority : 'medium';
      const { data, error } = await db.from('workforce_board_cases').insert({
        participant_name: str(body.participantName) || null,
        subject,
        priority,
        status: 'open',
        board_notes: str(body.notes, 2000) || null,
      }).select('id').single();
      if (error) return fail('Failed to create case', 500);
      return done({ id: data.id });
    }
    case 'marketplace-product-archive': {
      const id = str(body.id, 80);
      if (!id) return fail('Product id is required');
      const { data, error } = await db.from('marketplace_products')
        .update({ status: 'archived', updated_at: new Date().toISOString() })
        .eq('id', id).select('id').maybeSingle();
      if (error) return fail('Failed to archive product', 500);
      if (!data) return fail('Product not found', 404);
      return done({ id });
    }
    case 'marketplace-product-edit': {
      const id = str(body.id, 80);
      const title = str(body.title, 300);
      if (!id || !title) return fail('Product id and title are required');
      const update: Record<string, unknown> = { title, updated_at: new Date().toISOString() };
      const price = Number(body.price);
      if (body.price !== '' && body.price != null && Number.isFinite(price) && price >= 0) {
        update.price = price;
        update.price_cents = Math.round(price * 100);
      }
      const { data, error } = await db.from('marketplace_products')
        .update(update).eq('id', id).select('id').maybeSingle();
      if (error) return fail('Failed to update product', 500);
      if (!data) return fail('Product not found', 404);
      return done({ id });
    }
    case 'staff-task-create': {
      const title = str(body.title, 300);
      if (!title) return fail('Title is required');
      const { data, error } = await db.from('tasks').insert({
        title,
        description: str(body.description, 2000) || null,
        instructions: str(body.description, 2000) || null,
        status: 'pending',
        priority: ['low', 'medium', 'high', 'urgent'].includes(body.priority) ? body.priority : 'medium',
        assigned_to: auth.id,
        related_type: 'staff',
      }).select('id').single();
      if (error) return fail('Failed to create task', 500);
      return done({ id: data.id });
    }
    case 'staff-task-complete': {
      const id = str(body.id, 80);
      if (!id) return fail('Task id is required');
      const { data } = await db.from('tasks')
        .update({ status: 'completed' }).eq('id', id).select('id').maybeSingle();
      if (data) return done({ id });
      const { data: onboarding } = await db.from('staff_onboarding_tasks')
        .update({ status: 'complete' }).eq('id', id).select('id').maybeSingle();
      if (onboarding) return done({ id });
      return fail('Task not found', 404);
    }
    case 'crm-deal-advance': {
      const id = str(body.id, 80);
      if (!id) return fail('Deal id is required');
      const { data: deal, error } = await db.from('crm_deals').select('id, stage').eq('id', id).maybeSingle();
      if (error) return fail('Failed to load deal', 500);
      if (!deal) return fail('Deal not found', 404);
      const idx = DEAL_STAGES.indexOf(deal.stage);
      if (idx < 0 || idx >= DEAL_STAGES.length - 1) return fail('Deal is already at the final stage', 409);
      const next = DEAL_STAGES[idx + 1];
      const { error: updateError } = await db.from('crm_deals')
        .update({ stage: next, updated_at: new Date().toISOString() }).eq('id', id);
      if (updateError) return fail('Failed to move deal stage', 500);
      return done({ id, stage: next });
    }
    case 'barrier-create': {
      const type = str(body.type, 120);
      if (!type) return fail('Barrier type is required');
      const participantId = str(body.participantId, 80);
      const { data, error } = await db.from('participant_barriers').insert({
        participant_id: /^[0-9a-f-]{36}$/i.test(participantId) ? participantId : null,
        barrier_type: type,
        description: str(body.description, 2000) || null,
        status: 'active',
      }).select('id').single();
      if (error) return fail('Failed to create barrier record', 500);
      return done({ id: data.id });
    }
    case 'delegate-add': {
      if (auth.role !== 'admin' && auth.role !== 'super_admin') return fail('Admin access required', 403);
      const email = str(body.email, 320).toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('A valid email is required');
      const role = DELEGATE_ROLES.includes(body.role) ? body.role : 'delegate';
      const { data: profile } = await db.from('profiles').select('id, full_name').ilike('email', email).maybeSingle();
      if (!profile) return fail('No platform user with that email; invite them first', 404);
      const expires = str(body.expiresAt, 40);
      const { data, error } = await db.from('delegates').insert({
        user_id: profile.id,
        name: profile.full_name ?? null,
        email,
        role,
        is_active: true,
        can_view_reports: role !== 'delegate',
        expires_at: expires ? new Date(expires).toISOString() : null,
        granted_by: auth.id,
      }).select('id').single();
      if (error) return fail('Failed to add delegate', 500);
      return done({ id: data.id, role });
    }
    case 'delegate-remove': {
      if (auth.role !== 'admin' && auth.role !== 'super_admin') return fail('Admin access required', 403);
      const id = str(body.id, 80);
      if (!id) return fail('Delegate id is required');
      const { data, error } = await db.from('delegates')
        .update({ is_active: false, revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', id).select('id').maybeSingle();
      if (error) return fail('Failed to remove delegate', 500);
      if (!data) return fail('Delegate not found', 404);
      return done({ id });
    }
    case 'leave-decide': {
      const id = str(body.id, 80);
      const decision = body.decision === 'approved' ? 'approved' : body.decision === 'denied' ? 'denied' : null;
      if (!id || !decision) return fail('Leave request id and decision are required');
      const { data, error } = await db.from('leave_requests')
        .update({ status: decision, reviewed_by: auth.id, reviewed_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'pending').select('id, employee_id').maybeSingle();
      if (error) return fail('Failed to record leave decision', 500);
      if (!data) return fail('Pending leave request not found', 404);
      return done({ id, decision });
    }
    case 'ticket-claim': {
      const id = str(body.id, 80);
      if (!id) return fail('Ticket id is required');
      const { data, error } = await db.from('customer_service_tickets')
        .update({ staff_id: auth.id, status: 'in_progress' })
        .eq('id', id).select('id').maybeSingle();
      if (error) return fail('Failed to claim ticket', 500);
      if (!data) return fail('Ticket not found', 404);
      return done({ id });
    }
    default:
      return fail('Unknown action');
  }
}
