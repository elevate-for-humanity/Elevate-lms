/**
 * lib/org/invites.ts
 *
 * The producer half of the organization-invite system.
 *
 * The acceptance half already existed (marketing /invite/[token] page, the
 * LMS /accept-invite surface, the org_invites table, the
 * get_org_invite_by_token RPC, and lib/email/sendOrgInviteEmail.ts), but
 * nothing anywhere created an invite: no insert into org_invites, no token
 * minted, no URL built — production org_invites sat at 0 rows. This module
 * is the single creation/acceptance service both sender surfaces and both
 * accept routes use:
 *
 *   - Admin/staff surface  → POST /api/admin/organizations/[orgId]/invites
 *   - Program-holder surface → POST /api/program-holder/invites
 *   - Marketing accept     → POST /api/org/invite/[token]/accept
 *   - LMS accept           → GET|POST /api/org/accept-invite
 *
 * Exactly-once email: an invite row is emailed only while its
 * email_sent_at is null, and the timestamp is written in the same flow
 * immediately after a successful send. Re-submitting the same
 * organization + email while a pending invite is still valid returns the
 * existing invite and sends nothing. An expired pending invite is renewed
 * in place (new token, new expiry, email_sent_at reset) and emailed once.
 * A partial unique index on (organization_id, lower(email)) for pending
 * invites (migration 20261231040000) makes the one-pending-invite rule a
 * database fact, not just an application hope.
 *
 * Roles use the canonical organization vocabulary — the same set the
 * organization_users.role CHECK constraint enforces — so an accepted
 * invite lands in organization_users with no translation layer. (The
 * legacy org_invites role CHECK used a different vocabulary; the same
 * migration aligns it.)
 */

import { randomBytes } from 'crypto';
import { sendOrgInviteEmail } from '@/lib/email/sendOrgInviteEmail';
import { siteUrls } from '@/lib/utils/site-urls';
import { logger } from '@/lib/logger';

export const ORG_INVITE_ROLES = [
  'org_owner',
  'org_admin',
  'instructor',
  'reviewer',
  'report_viewer',
] as const;

export type OrgInviteRole = (typeof ORG_INVITE_ROLES)[number];

export const ORG_INVITE_TTL_DAYS = 7;

export interface OrgInviteRow {
  id: string;
  organization_id: string;
  email: string;
  invitee_name: string | null;
  role: string;
  token: string;
  expires_at: string;
  accepted_at: string | null;
  email_sent_at: string | null;
  created_by: string | null;
  created_at: string | null;
}

export interface CreateOrgInviteInput {
  organizationId: string;
  email: string;
  inviteeName?: string | null;
  role: OrgInviteRole;
  createdBy: string;
  inviterName?: string | null;
}

export interface CreateOrgInviteResult {
  invite: OrgInviteRow;
  organizationName: string;
  inviteUrl: string;
  /** True when this call created (or renewed) the invite row. */
  created: boolean;
  /** True when this call actually sent the email. */
  emailSent: boolean;
}

export class OrgInviteError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function buildOrgInviteUrl(token: string): string {
  return `${siteUrls.site}/invite/${token}`;
}

function mintToken(): string {
  return randomBytes(32).toString('hex');
}

function expiryFrom(now: Date): string {
  return new Date(now.getTime() + ORG_INVITE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

const INVITE_COLUMNS =
  'id, organization_id, email, invitee_name, role, token, expires_at, accepted_at, email_sent_at, created_by, created_at';

async function sendInviteEmailOnce(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  invite: OrgInviteRow,
  organizationName: string,
  inviterName?: string | null,
): Promise<boolean> {
  if (invite.email_sent_at) return false;

  const result = await sendOrgInviteEmail({
    to: invite.email,
    inviteUrl: buildOrgInviteUrl(invite.token),
    organizationName,
    inviterName: inviterName ?? undefined,
  });

  if (!result.success) {
    // The row stays unsent so a later retry can deliver it; the caller
    // surfaces the failure instead of pretending the invite went out.
    logger.error('Org invite email failed to send', { inviteId: invite.id, error: result.error });
    throw new OrgInviteError(502, 'INVITE_EMAIL_FAILED', 'The invitation email could not be sent. Please try again.');
  }

  const { data, error } = await db
    .from('org_invites')
    .update({ email_sent_at: new Date().toISOString() })
    .eq('id', invite.id)
    .is('email_sent_at', null)
    .select(INVITE_COLUMNS)
    .maybeSingle();

  if (error) {
    logger.error('Org invite email_sent_at stamp failed', { inviteId: invite.id, error });
    return true; // the email did go out; never resend because of a stamp failure
  }

  if (data) invite.email_sent_at = data.email_sent_at;
  return true;
}

/**
 * Create (or idempotently return) a pending invite for an organization and
 * send its email exactly once. Authorization is the caller's job — this
 * service assumes the caller has already proven the sender may invite into
 * `input.organizationId`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createOrgInvite(db: any, input: CreateOrgInviteInput): Promise<CreateOrgInviteResult> {
  const email = input.email.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new OrgInviteError(400, 'INVALID_EMAIL', 'A valid invitee email is required.');
  }
  if (!ORG_INVITE_ROLES.includes(input.role)) {
    throw new OrgInviteError(400, 'INVALID_ROLE', 'A valid organization role is required.');
  }

  const { data: org, error: orgError } = await db
    .from('organizations')
    .select('id, name')
    .eq('id', input.organizationId)
    .maybeSingle();

  if (orgError) throw new OrgInviteError(500, 'ORG_LOOKUP_FAILED', 'Could not load the organization.');
  if (!org) throw new OrgInviteError(404, 'ORG_NOT_FOUND', 'Organization not found.');

  const now = new Date();

  const { data: existingRows, error: existingError } = await db
    .from('org_invites')
    .select(INVITE_COLUMNS)
    .eq('organization_id', input.organizationId)
    .eq('email', email)
    .is('accepted_at', null)
    .order('created_at', { ascending: false })
    .limit(1);

  if (existingError) {
    throw new OrgInviteError(500, 'INVITE_LOOKUP_FAILED', 'Could not check for an existing invitation.');
  }

  const existing = (existingRows?.[0] ?? null) as OrgInviteRow | null;

  if (existing && new Date(existing.expires_at) > now) {
    // Idempotent return: a live pending invite already exists for this
    // person at this organization. Send nothing, create nothing.
    return {
      invite: existing,
      organizationName: org.name,
      inviteUrl: buildOrgInviteUrl(existing.token),
      created: false,
      emailSent: false,
    };
  }

  let invite: OrgInviteRow;

  if (existing) {
    // Expired pending invite: renew the same row in place (new token, new
    // expiry, send stamp reset) so the pending-uniqueness rule still holds.
    const { data, error } = await db
      .from('org_invites')
      .update({
        token: mintToken(),
        role: input.role,
        invitee_name: input.inviteeName ?? existing.invitee_name,
        expires_at: expiryFrom(now),
        email_sent_at: null,
        created_by: input.createdBy,
      })
      .eq('id', existing.id)
      .is('accepted_at', null)
      .select(INVITE_COLUMNS)
      .single();

    if (error || !data) {
      throw new OrgInviteError(500, 'INVITE_RENEW_FAILED', 'Could not renew the expired invitation.');
    }
    invite = data as OrgInviteRow;
  } else {
    const { data, error } = await db
      .from('org_invites')
      .insert({
        organization_id: input.organizationId,
        email,
        invitee_name: input.inviteeName ?? null,
        role: input.role,
        token: mintToken(),
        expires_at: expiryFrom(now),
        created_by: input.createdBy,
      })
      .select(INVITE_COLUMNS)
      .single();

    if (error || !data) {
      // A concurrent create won the pending-uniqueness race: return the
      // winner's row without sending a second email.
      if (error && (error as { code?: string }).code === '23505') {
        const { data: winnerRows } = await db
          .from('org_invites')
          .select(INVITE_COLUMNS)
          .eq('organization_id', input.organizationId)
          .eq('email', email)
          .is('accepted_at', null)
          .order('created_at', { ascending: false })
          .limit(1);
        const winner = winnerRows?.[0] as OrgInviteRow | undefined;
        if (winner) {
          return {
            invite: winner,
            organizationName: org.name,
            inviteUrl: buildOrgInviteUrl(winner.token),
            created: false,
            emailSent: false,
          };
        }
      }
      throw new OrgInviteError(500, 'INVITE_CREATE_FAILED', 'Could not create the invitation.');
    }
    invite = data as OrgInviteRow;
  }

  const emailSent = await sendInviteEmailOnce(db, invite, org.name, input.inviterName);

  return {
    invite,
    organizationName: org.name,
    inviteUrl: buildOrgInviteUrl(invite.token),
    created: true,
    emailSent,
  };
}

export interface OrgInviteDetails {
  id: string;
  organization_id: string;
  organization_name: string;
  email: string;
  invitee_name: string | null;
  role: string;
  expires_at: string;
  accepted_at: string | null;
}

/**
 * Read an invite by token for the accept surfaces. Returns null when the
 * token does not exist.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getOrgInviteByToken(db: any, token: string): Promise<OrgInviteDetails | null> {
  const { data, error } = await db
    .from('org_invites')
    .select('id, organization_id, email, invitee_name, role, expires_at, accepted_at, organizations(name)')
    .eq('token', token)
    .maybeSingle();

  if (error || !data) return null;

  return {
    id: data.id,
    organization_id: data.organization_id,
    organization_name: data.organizations?.name ?? 'your organization',
    email: data.email,
    invitee_name: data.invitee_name ?? null,
    role: data.role,
    expires_at: data.expires_at,
    accepted_at: data.accepted_at ?? null,
  };
}

export interface AcceptOrgInviteResult {
  organizationId: string;
  organizationName: string;
  role: string;
  alreadyMember: boolean;
}

/**
 * Accept an invite for an authenticated user: claim the invite exactly
 * once (conditional update on accepted_at IS NULL), then land the user in
 * organization_users with the invite's role. An existing active membership
 * is never downgraded by an invite — its role stands, and the invite is
 * still consumed.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function acceptOrgInvite(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  token: string,
  user: { id: string; email?: string | null },
): Promise<AcceptOrgInviteResult> {
  const invite = await getOrgInviteByToken(db, token);
  if (!invite) throw new OrgInviteError(404, 'INVITE_NOT_FOUND', 'Invalid or expired invitation.');
  if (invite.accepted_at) {
    throw new OrgInviteError(409, 'INVITE_ALREADY_ACCEPTED', 'This invitation has already been accepted.');
  }
  if (new Date(invite.expires_at) < new Date()) {
    throw new OrgInviteError(410, 'INVITE_EXPIRED', 'This invitation has expired.');
  }

  // Claim first: only one accept can win this update.
  const { data: claimed, error: claimError } = await db
    .from('org_invites')
    .update({ accepted_at: new Date().toISOString() })
    .eq('id', invite.id)
    .is('accepted_at', null)
    .select('id')
    .maybeSingle();

  if (claimError) throw new OrgInviteError(500, 'INVITE_ACCEPT_FAILED', 'Could not accept the invitation.');
  if (!claimed) {
    throw new OrgInviteError(409, 'INVITE_ALREADY_ACCEPTED', 'This invitation has already been accepted.');
  }

  try {
    const { data: membership } = await db
      .from('organization_users')
      .select('id, role, status')
      .eq('organization_id', invite.organization_id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (membership) {
      if (membership.status !== 'active') {
        const { error: reactivateError } = await db
          .from('organization_users')
          .update({ status: 'active', updated_at: new Date().toISOString() })
          .eq('id', membership.id);
        if (reactivateError) throw reactivateError;
      }
      return {
        organizationId: invite.organization_id,
        organizationName: invite.organization_name,
        role: membership.role,
        alreadyMember: true,
      };
    }

    const { error: insertError } = await db.from('organization_users').insert({
      organization_id: invite.organization_id,
      user_id: user.id,
      role: invite.role,
      status: 'active',
    });

    if (insertError) throw insertError;

    return {
      organizationId: invite.organization_id,
      organizationName: invite.organization_name,
      role: invite.role,
      alreadyMember: false,
    };
  } catch (err) {
    // Membership write failed after the claim: release the claim so the
    // invitee can retry instead of being locked out by a consumed invite.
    await db
      .from('org_invites')
      .update({ accepted_at: null })
      .eq('id', invite.id)
      .then(undefined, () => undefined);
    if (err instanceof OrgInviteError) throw err;
    throw new OrgInviteError(500, 'MEMBERSHIP_CREATE_FAILED', 'Could not complete joining the organization.');
  }
}
