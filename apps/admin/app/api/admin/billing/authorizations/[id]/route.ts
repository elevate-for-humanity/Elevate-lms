import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getAdminDocumentUrlByPath } from '@/lib/admin/document-access';
import { provisionPayPalSubscription } from '@/lib/billing/providers/paypal-subscriptions';

const Input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('reject'), reason: z.string().trim().min(3).max(500) }),
]);

/**
 * Fresh signed URL for the authorization's signed release document.
 * Staff must be able to read what they are approving — the subscriptions
 * table previously showed only the file name. URLs are minted on demand
 * (60s TTL) instead of at page render so they are not stale on click.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireRole(['admin', 'super_admin']);
  const { id } = await params;
  const db = await requireAdminClient();
  const { data: authorization, error } = await db
    .from('billing_migration_authorizations')
    .select('id,document_path,document_name')
    .eq('id', id)
    .maybeSingle();
  if (error || !authorization)
    return NextResponse.json({ error: 'Authorization request not found.' }, { status: 404 });
  if (!authorization.document_path)
    return NextResponse.json({ error: 'No signed document uploaded yet.' }, { status: 409 });
  const urls = await getAdminDocumentUrlByPath({
    adminId: user.id,
    filePaths: [authorization.document_path],
    context: 'billing_authorization_review',
  });
  const url = urls[authorization.document_path];
  if (!url)
    return NextResponse.json({ error: 'The stored file is unavailable.' }, { status: 409 });
  try {
    await db.from('admin_audit_events').insert({
      actor_user_id: user.id,
      action: 'DOCUMENT_URL_ISSUED',
      target_type: 'billing_migration_authorization',
      target_id: authorization.id,
      metadata: { context: 'billing_authorization_review' },
    });
  } catch {
    // Audit logging must not block a read.
  }
  return NextResponse.json({ url, documentName: authorization.document_name });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireRole(['admin', 'super_admin']);
  const parsed = Input.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: 'Invalid review action.' }, { status: 400 });
  const { id } = await params;
  const db = await requireAdminClient();
  const { data: authorization, error } = await db
    .from('billing_migration_authorizations')
    .select('id,status,document_path,billing_schedule_id,user_id,product_name,amount_cents,cadence')
    .eq('id', id)
    .maybeSingle();
  if (error || !authorization)
    return NextResponse.json({ error: 'Authorization request not found.' }, { status: 404 });
  if (!authorization.document_path)
    return NextResponse.json(
      { error: 'A signed document must be uploaded before review.' },
      { status: 409 },
    );
  if (parsed.data.action === 'approve') {
    // Approval requires a linked replacement schedule (the PayPal setup
    // runs against it). If staff created the schedule after the release
    // was submitted — or the schedule-creation auto-link missed because
    // the email did not match — link the learner's matching schedule now
    // instead of failing with a dead end. Same match the schedule-creation
    // endpoint uses, scoped to this learner. Only one candidate may match.
    let scheduleId = authorization.billing_schedule_id;
    if (!scheduleId) {
      const { data: candidates } = await db
        .from('billing_schedules')
        .select('id')
        .eq('customer_external_key', `user:${authorization.user_id}`)
        .eq('product_name', authorization.product_name)
        .eq('amount_cents', authorization.amount_cents)
        .eq('cadence', authorization.cadence)
        .order('created_at', { ascending: false })
        .limit(2);
      if (!candidates || candidates.length !== 1)
        return NextResponse.json(
          {
            error:
              'A replacement schedule must be linked before approval. No single matching billing schedule was found for this learner — create or link one first.',
          },
          { status: 409 },
        );
      scheduleId = candidates[0].id;
      const linked = await db
        .from('billing_migration_authorizations')
        .update({ billing_schedule_id: scheduleId, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('status', 'submitted');
      if (linked.error)
        return NextResponse.json({ error: 'Authorization could not be approved.' }, { status: 500 });
    }
    const approved = await db
      .from('billing_migration_authorizations')
      .update({
        status: 'approved',
        reviewed_at: new Date().toISOString(),
        reviewed_by: user.id,
        rejection_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', 'submitted')
      .select('id')
      .maybeSingle();
    if (approved.error || !approved.data) {
      return NextResponse.json({ error: 'Authorization could not be approved.' }, { status: 500 });
    }
    const schedule = await db
      .from('billing_schedules')
      .select('*')
      .eq('id', scheduleId)
      .single();
    if (schedule.error) {
      return NextResponse.json({ ok: true, status: 'approved', setupPending: true });
    }
    try {
      const paypal = await provisionPayPalSubscription(db, schedule.data);
      return NextResponse.json({
        ok: true,
        status: 'approved',
        setupPending: paypal.status !== 'active' && paypal.status !== 'manual_invoice',
        approvalUrl: paypal.approvalUrl,
      });
    } catch {
      // The signed release stays approved. Admin can retry provider setup
      // without asking the learner to upload the same legal evidence again.
      return NextResponse.json({ ok: true, status: 'approved', setupPending: true });
    }
  }
  if (authorization.billing_schedule_id)
    await db
      .from('billing_schedules')
      .update({ status: 'paused', updated_at: new Date().toISOString() })
      .eq('id', authorization.billing_schedule_id);
  const rejected = await db
    .from('billing_migration_authorizations')
    .update({
      status: 'rejected',
      reviewed_at: new Date().toISOString(),
      reviewed_by: user.id,
      rejection_reason: parsed.data.reason,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .in('status', ['submitted', 'rejected'])
    .select('id')
    .maybeSingle();
  if (rejected.error || !rejected.data)
    return NextResponse.json({ error: 'Authorization could not be rejected.' }, { status: 500 });
  return NextResponse.json({ ok: true, status: 'rejected' });
}
