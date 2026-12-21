import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { writePlatformAuditEvent } from '@/lib/audit/platform-audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mailbox directory management (shell audit M2). The directory used to be
 * read-only — a wrong or inactive mailbox could only be repaired by a
 * migration. Admins can now create shared/department mailboxes, rename,
 * activate/deactivate, and add/remove members, audit-logged, with guards:
 * the last member cannot be removed, an individual mailbox's owner cannot
 * be removed, and the operator (admin) mailbox cannot be deactivated.
 */
const ADDRESS = /^[a-z0-9][a-z0-9._-]*@elevateforhumanity\.org$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCESS_LEVELS = ['owner', 'manager', 'member'];

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== 'string') return fail('Choose an action.');
  const db = await requireAdminClient();
  const actorId = (auth as any).id ?? (auth as any).user?.id ?? null;

  async function audit(action: string, mailboxId: string | null, metadata: Record<string, unknown>) {
    const { data: profile } = actorId
      ? await db.from('profiles').select('tenant_id,organization_id').eq('id', actorId).maybeSingle()
      : { data: null };
    const organizationId = profile?.tenant_id ?? profile?.organization_id;
    if (!organizationId) return;
    await writePlatformAuditEvent({
      organizationId,
      actorUserId: actorId,
      action,
      resourceType: 'communication_email_mailbox',
      resourceId: mailboxId,
      metadata,
    });
  }

  if (body.action === 'create') {
    const address = String(body.address ?? '').trim().toLowerCase();
    const displayName = String(body.displayName ?? '').trim();
    if (!ADDRESS.test(address))
      return fail('Use a lowercase @elevateforhumanity.org address for the shared mailbox.');
    if (displayName.length < 2 || displayName.length > 120)
      return fail('Give the mailbox a display name (2–120 characters).');
    const { data: mailbox, error } = await db
      .from('communication_email_mailboxes')
      .insert({
        address,
        display_name: displayName,
        mailbox_kind: 'department',
        active: true,
        created_by: actorId,
      })
      .select('id,address,display_name,mailbox_kind,active')
      .single();
    if (error)
      return fail(
        error.code === '23505' ? 'That mailbox address already exists.' : 'Mailbox could not be created.',
        error.code === '23505' ? 409 : 500,
      );
    if (actorId) {
      await db.from('communication_email_mailbox_members').insert({
        mailbox_id: mailbox.id,
        user_id: actorId,
        access_level: 'owner',
      });
    }
    await audit('mailbox.created', mailbox.id, { address });
    return NextResponse.json({ mailbox }, { status: 201 });
  }

  const mailboxId = String(body.mailboxId ?? '');
  if (!UUID.test(mailboxId)) return fail('Choose a valid mailbox.');
  const { data: mailbox } = await db
    .from('communication_email_mailboxes')
    .select('id,address,display_name,mailbox_kind,active,owner_user_id')
    .eq('id', mailboxId)
    .maybeSingle();
  if (!mailbox) return fail('That mailbox does not exist.', 404);

  if (body.action === 'rename') {
    const displayName = String(body.displayName ?? '').trim();
    if (displayName.length < 2 || displayName.length > 120)
      return fail('Give the mailbox a display name (2–120 characters).');
    const { error } = await db
      .from('communication_email_mailboxes')
      .update({ display_name: displayName, updated_at: new Date().toISOString() })
      .eq('id', mailboxId);
    if (error) return fail('Mailbox could not be renamed.', 500);
    await audit('mailbox.renamed', mailboxId, { displayName });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'set_active') {
    const active = body.active === true;
    if (!active && mailbox.owner_user_id && mailbox.owner_user_id === actorId)
      return fail('You cannot deactivate your own operator mailbox.', 409);
    const { error } = await db
      .from('communication_email_mailboxes')
      .update({ active, updated_at: new Date().toISOString() })
      .eq('id', mailboxId);
    if (error) return fail('Mailbox status could not be changed.', 500);
    await audit(active ? 'mailbox.activated' : 'mailbox.deactivated', mailboxId, {
      address: mailbox.address,
    });
    return NextResponse.json({ ok: true, active });
  }

  if (body.action === 'add_member') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const accessLevel = ACCESS_LEVELS.includes(body.accessLevel) ? body.accessLevel : 'member';
    if (!email) return fail('Enter the team member’s email.');
    const { data: profile } = await db
      .from('profiles')
      .select('id,email,full_name')
      .ilike('email', email)
      .maybeSingle();
    if (!profile) return fail('No account exists for that email.', 404);
    const { error } = await db
      .from('communication_email_mailbox_members')
      .upsert(
        { mailbox_id: mailboxId, user_id: profile.id, access_level: accessLevel },
        { onConflict: 'mailbox_id,user_id' },
      );
    if (error) return fail('Member could not be added.', 500);
    await audit('mailbox.member_added', mailboxId, { userId: profile.id, accessLevel });
    return NextResponse.json({ ok: true, member: { userId: profile.id, accessLevel } });
  }

  if (body.action === 'remove_member') {
    const userId = String(body.userId ?? '');
    if (!UUID.test(userId)) return fail('Choose a valid member.');
    if (mailbox.owner_user_id === userId)
      return fail('The mailbox owner cannot be removed. Deactivate the mailbox instead.', 409);
    const { data: members } = await db
      .from('communication_email_mailbox_members')
      .select('user_id')
      .eq('mailbox_id', mailboxId);
    if ((members ?? []).length <= 1)
      return fail('A mailbox must keep at least one member. Add someone else first.', 409);
    const { error } = await db
      .from('communication_email_mailbox_members')
      .delete()
      .eq('mailbox_id', mailboxId)
      .eq('user_id', userId);
    if (error) return fail('Member could not be removed.', 500);
    await audit('mailbox.member_removed', mailboxId, { userId });
    return NextResponse.json({ ok: true });
  }

  return fail('Unknown action.');
}
