/**
 * GET  /api/program-holder/invites
 *   The organizations the signed-in program holder may invite into (their
 *   own org_admin/org_owner memberships) and the invites they have sent.
 *
 * POST /api/program-holder/invites
 *   Creates an invite into one of the holder's OWN organizations and
 *   emails it exactly once.
 *   Body: { email: string; inviteeName?: string; role: OrgInviteRole;
 *           organizationId?: string }
 *
 * Tenant isolation is enforced here, at the API layer: the organization
 * is never taken on trust from the request. The holder's invitable
 * organizations are resolved from their active organization_users
 * memberships, the requested organization must be one of them, and a
 * holder can never grant a role above their own in that organization.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { ORG_ROLE_HIERARCHY, type OrgRole } from '@/lib/auth/org-guard';
import { createOrgInvite, ORG_INVITE_ROLES, OrgInviteError, type OrgInviteRole } from '@/lib/org/invites';
import { safeError, safeInternalError } from '@/lib/api/safe-error';

export const dynamic = 'force-dynamic';

interface InvitableOrg {
  organizationId: string;
  organizationName: string;
  role: OrgRole;
}

async function resolveInvitableOrgs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  userId: string,
): Promise<InvitableOrg[]> {
  const { data, error } = await db
    .from('organization_users')
    .select('organization_id, role, organizations(name)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .in('role', ['org_admin', 'org_owner']);

  if (error) throw error;

  return (data ?? []).map((row: { organization_id: string; role: string; organizations?: { name?: string } | null }) => ({
    organizationId: row.organization_id,
    organizationName: row.organizations?.name ?? 'Organization',
    role: row.role as OrgRole,
  }));
}

export async function GET() {
  const ctx = await requireProgramHolder();
  if (ctx.mode !== 'holder') return safeError('Forbidden', 403);

  let orgs: InvitableOrg[];
  try {
    orgs = await resolveInvitableOrgs(ctx.db, ctx.user.id);
  } catch (err) {
    return safeInternalError(err, 'Failed to load your organizations');
  }

  if (orgs.length === 0) {
    return NextResponse.json({ ok: true, organizations: [], invites: [] });
  }

  const { data: invites, error } = await ctx.db
    .from('org_invites')
    .select('id, organization_id, email, invitee_name, role, expires_at, accepted_at, email_sent_at, created_at')
    .eq('created_by', ctx.user.id)
    .in('organization_id', orgs.map((o) => o.organizationId))
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return safeInternalError(error, 'Failed to list invites');

  return NextResponse.json({ ok: true, organizations: orgs, invites: invites ?? [] });
}

const createSchema = z.object({
  email: z.string().email(),
  inviteeName: z.string().min(1).max(120).optional(),
  role: z.enum(ORG_INVITE_ROLES),
  organizationId: z.string().uuid().optional(),
});

export async function POST(request: NextRequest) {
  const ctx = await requireProgramHolder();
  if (ctx.mode !== 'holder') return safeError('Forbidden', 403);

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await request.json());
  } catch {
    return safeError('email, optional inviteeName, and a valid role are required', 400);
  }

  let orgs: InvitableOrg[];
  try {
    orgs = await resolveInvitableOrgs(ctx.db, ctx.user.id);
  } catch (err) {
    return safeInternalError(err, 'Failed to load your organizations');
  }

  if (orgs.length === 0) {
    return safeError(
      'No organization is linked to your holder account for invites yet. An Elevate admin can link your organization.',
      403,
    );
  }

  const target = body.organizationId
    ? orgs.find((o) => o.organizationId === body.organizationId)
    : orgs.length === 1
      ? orgs[0]
      : undefined;

  if (!target) {
    return safeError(
      body.organizationId
        ? 'You can only invite into your own organization.'
        : 'Choose which of your organizations this invite is for.',
      body.organizationId ? 403 : 400,
    );
  }

  // A holder can never grant a role above their own in that organization.
  const requestedLevel = ORG_ROLE_HIERARCHY.indexOf(body.role as OrgRole);
  const ownLevel = ORG_ROLE_HIERARCHY.indexOf(target.role);
  if (requestedLevel > ownLevel) {
    return safeError(`You cannot grant a role above your own (${target.role}).`, 403);
  }

  try {
    const result = await createOrgInvite(ctx.db, {
      organizationId: target.organizationId,
      email: body.email,
      inviteeName: body.inviteeName ?? null,
      role: body.role as OrgInviteRole,
      createdBy: ctx.user.id,
      inviterName: ctx.profile.full_name ?? null,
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
