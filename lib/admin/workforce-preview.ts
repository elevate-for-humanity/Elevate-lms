import 'server-only';
import { cookies } from 'next/headers';
import { requireAdminClient } from '@/lib/supabase/admin';
import { verifyPortalPreviewHandoff } from './portal-preview-handoff';
import { WORKFORCE_PREVIEW_SESSION_COOKIE } from './workforce-preview-cookie';

export { WORKFORCE_PREVIEW_SESSION_COOKIE } from './workforce-preview-cookie';

const ADMIN_ROLES = new Set(['admin', 'super_admin']);

export type WorkforcePartnerRecord = {
  id: string;
  name: string;
  agencyNames: string[];
  contactName: string | null;
  contactEmail: string | null;
  isActive: boolean;
};

export function toWorkforcePartnerRecord(row: any): WorkforcePartnerRecord {
  return {
    id: row.id,
    name: row.name,
    agencyNames: Array.isArray(row.agency_names) ? row.agency_names.map(String) : [],
    contactName: row.contact_name ?? null,
    contactEmail: row.contact_email ?? null,
    isActive: row.is_active !== false,
  };
}

/**
 * Resolve the admin's selected-workforce-partner preview, mirroring the
 * employer preview (lib/admin/employer-preview.ts): a signed, short-lived
 * handoff cookie naming the actor and the selected partner, re-verified
 * against live records on every read. Before this existed (Dec 7, 2026
 * sweep) there was no workforce-partner record and no partner-scoped entry
 * into the Workforce portal at all.
 */
export async function resolveWorkforceAdminPreview(): Promise<{
  actorId: string;
  actorEmail: string;
  actorRole: string;
  partner: WorkforcePartnerRecord;
} | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(WORKFORCE_PREVIEW_SESSION_COOKIE)?.value || '';
  const handoff = verifyPortalPreviewHandoff(token);
  if (!handoff) return null;

  const db = await requireAdminClient();
  const [{ data: actor }, { data: partner }] = await Promise.all([
    db
      .from('profiles')
      .select('id,role,email,is_active,suspended')
      .eq('id', handoff.actorId)
      .maybeSingle(),
    db
      .from('workforce_partners')
      .select('id,name,agency_names,contact_name,contact_email,is_active')
      .eq('id', handoff.targetId)
      .maybeSingle(),
  ]);

  if (
    !actor?.id ||
    actor.is_active === false ||
    actor.suspended === true ||
    !ADMIN_ROLES.has(String(actor.role || '')) ||
    !partner?.id ||
    partner.is_active === false
  )
    return null;

  return {
    actorId: actor.id as string,
    actorEmail: (actor.email as string | null) || '',
    actorRole: String(actor.role || 'admin'),
    partner: toWorkforcePartnerRecord(partner),
  };
}

/** The partner a signed-in portal user belongs to, if any. */
export async function resolveWorkforcePartnerForUser(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  userId: string,
): Promise<WorkforcePartnerRecord | null> {
  const { data: membership } = await db
    .from('workforce_partner_users')
    .select('partner_id')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();
  if (!membership?.partner_id) return null;
  const { data: partner } = await db
    .from('workforce_partners')
    .select('id,name,agency_names,contact_name,contact_email,is_active')
    .eq('id', membership.partner_id)
    .maybeSingle();
  if (!partner?.id || partner.is_active === false) return null;
  return toWorkforcePartnerRecord(partner);
}

/**
 * Participant user ids a partner is scoped to: everyone named by that
 * partner's referrals — directly (referral.user_id) or through the referred
 * application (applications.user_id). Referrals match by the partner FK or,
 * for rows that predate it, by agency_name spelling.
 */
export async function loadWorkforcePartnerParticipantIds(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  partner: WorkforcePartnerRecord,
): Promise<{ userIds: string[]; referrals: any[] }> {
  const { data: byFk } = await db
    .from('workforce_referrals')
    .select('id,user_id,application_id,agency_name,status,participant_name,created_at')
    .eq('workforce_partner_id', partner.id)
    .eq('archived', false);
  const referrals = (byFk ?? []) as any[];
  if (partner.agencyNames.length) {
    const { data: byName } = await db
      .from('workforce_referrals')
      .select('id,user_id,application_id,agency_name,status,participant_name,created_at')
      .in('agency_name', partner.agencyNames)
      .eq('archived', false);
    const seen = new Set(referrals.map((row) => row.id));
    for (const row of (byName ?? []) as any[]) {
      if (!seen.has(row.id)) referrals.push(row);
    }
  }
  referrals.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));

  const userIds = new Set<string>();
  for (const referral of referrals) {
    if (referral.user_id) userIds.add(referral.user_id);
  }
  const applicationIds = referrals
    .map((row) => row.application_id)
    .filter(Boolean) as string[];
  if (applicationIds.length) {
    const { data: applications } = await db
      .from('applications')
      .select('id,user_id')
      .in('id', applicationIds);
    for (const application of (applications ?? []) as any[]) {
      if (application.user_id) userIds.add(application.user_id);
    }
  }
  return { userIds: [...userIds], referrals };
}
