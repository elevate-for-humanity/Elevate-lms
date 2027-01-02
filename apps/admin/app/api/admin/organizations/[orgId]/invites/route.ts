/**
 * GET  /api/admin/organizations/[orgId]/invites
 *   Lists invites for an organization (newest first). Platform staff only.
 *
 * POST /api/admin/organizations/[orgId]/invites
 *   Creates an organization invite and emails it exactly once.
 *   Body: { email: string; inviteeName?: string; role: OrgInviteRole }
 *   Returns: { ok, created, emailSent, invite: {...}, inviteUrl }
 *
 * The producer half of the org-invite system (lib/org/invites.ts). Before
 * this route existed, nothing inserted into org_invites at all — the
 * accept page, table, RPC, and email sender were built with no way to
 * create an invitation.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { createOrgInvite, ORG_INVITE_ROLES, OrgInviteError } from '@/lib/org/invites';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orgId: string }> },
) {
  const rl = await applyRateLimit(request, 'api');
  if (rl) return rl;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const { orgId } = await params;
  const db = await requireAdminClient();
  if (!db) return safeError('Service unavailable', 503);

  const { data, error } = await db
    .from('org_invites')
    .select('id, email, invitee_name, role, expires_at, accepted_at, email_sent_at, created_at')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return safeInternalError(error, 'Failed to list invites');
  return NextResponse.json({ ok: true, invites: data ?? [] });
}

const createSchema = z.object({
  email: z.string().email(),
  inviteeName: z.string().min(1).max(120).optional(),
  role: z.enum(ORG_INVITE_ROLES),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ orgId: string }> },
) {
  const rl = await applyRateLimit(request, 'strict');
  if (rl) return rl;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const { orgId } = await params;

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await request.json());
  } catch {
    return safeError('email, optional inviteeName, and a valid role are required', 400);
  }

  const db = await requireAdminClient();
  if (!db) return safeError('Service unavailable', 503);

  const { data: inviter } = await db
    .from('profiles')
    .select('full_name')
    .eq('id', auth.userId)
    .maybeSingle();

  try {
    const result = await createOrgInvite(db, {
      organizationId: orgId,
      email: body.email,
      inviteeName: body.inviteeName ?? null,
      role: body.role,
      createdBy: auth.userId,
      inviterName: inviter?.full_name ?? null,
    });

    return NextResponse.json(
      {
        ok: true,
        created: result.created,
        emailSent: result.emailSent,
        invite: {
          id: result.invite.id,
          email: result.invite.email,
          inviteeName: result.invite.invitee_name,
          role: result.invite.role,
          expiresAt: result.invite.expires_at,
          acceptedAt: result.invite.accepted_at,
        },
        inviteUrl: result.inviteUrl,
      },
      { status: result.created ? 201 : 200 },
    );
  } catch (err) {
    if (err instanceof OrgInviteError) return safeError(err.message, err.status);
    return safeInternalError(err, 'Failed to create invite');
  }
}
