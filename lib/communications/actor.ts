import 'server-only';

import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { normalizeRoles } from '@/lib/rbac/role-matrix';

const COMMUNICATION_ROLES = new Set([
  'super_admin','admin','org_admin','staff','program_holder','programholder',
  'site_coordinator','provider_admin','host_shop','host_shop_admin','hostshop','partner','employer','instructor','case_manager','counselor','advisor'
]);

async function resolveCommunicationActor(options: { assignedPhone?: boolean } = {}) {
  const db = await requireAdminClient();

  // Cross-domain Admin previews use a short-lived signed handoff and may not
  // carry the LMS Supabase session. Resolve that verified subject first, then
  // fall back to the authenticated actor for ordinary holder sessions.
  const handoffPreview = await resolvePortalPreviewSubject(db, null);
  const auth = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token still identifies the actor. Both channels are
  // preserved — the handoff-preview check below reads the error
  // channel exactly as it did for the bare getUser call.
  const verified = await getVerifiedUser(auth);
  const authenticatedUser = verified.user;
  const error = verified.error;
  if ((error || !authenticatedUser) && !handoffPreview.previewing) {
    throw new Error('COMMUNICATIONS_UNAUTHENTICATED');
  }

  const preview = handoffPreview.previewing
    ? handoffPreview
    : await resolvePortalPreviewSubject(db, authenticatedUser?.id);
  const effectiveUserId = preview.previewing ? preview.userId : authenticatedUser!.id;

  const [profileResult, rolesResult] = await Promise.all([
    db.from('profiles').select('id,email,full_name,role,is_active,suspended').eq('id', effectiveUserId).maybeSingle(),
    db.from('user_roles').select('roles(name)').eq('user_id', effectiveUserId),
  ]);
  if (profileResult.error || rolesResult.error) throw new Error('COMMUNICATIONS_LOOKUP_UNAVAILABLE');
  const profile = profileResult.data;
  const roleRows = rolesResult.data;
  if (!profile || profile.is_active === false || profile.suspended === true) {
    throw new Error('COMMUNICATIONS_FORBIDDEN');
  }
  const roles = normalizeRoles([
    profile?.role,
    ...(roleRows ?? []).map((row: any) => row?.roles?.name),
  ]).filter(Boolean);
  if (!roles.some((role) => COMMUNICATION_ROLES.has(role))) {
    throw new Error('COMMUNICATIONS_FORBIDDEN');
  }

  const loadExtension = async () => db
    .from('communication_extensions')
    .select('*,communication_workspaces!inner(id,phone_system_id)')
    .eq('profile_id', effectiveUserId)
    .eq('enabled', true)
    .maybeSingle();
  // Phone-only grants need extension metadata during authorization. Ordinary
  // communication requests must pass holder checks before reading that data.
  let extension = options.assignedPhone === true ? (await loadExtension()).data : null;

  // A holder role alone does not authorize phone/email after its agreement or
  // approval has been withdrawn. Independent staff roles retain staff access.
  const holderRoles = new Set(['program_holder', 'site_coordinator', 'provider_admin']);
  if (roles.some(role => holderRoles.has(role)) && !roles.some(role => COMMUNICATION_ROLES.has(role) && !holderRoles.has(role))) {
    const { data: holder, error: holderError } = await db.from('program_holders')
      .select('status,approved_at,mou_terminated,suspended_at,terminated_at')
      .eq('user_id', effectiveUserId).maybeSingle();
    if (holderError) throw new Error('COMMUNICATIONS_LOOKUP_UNAVAILABLE');
    // An administrator's enabled extension is a phone-only grant, not a
    // training approval or access to email. Withdrawal checks still apply.
    const assignedPhone = options.assignedPhone === true && extension?.enabled === true;
    const holderStatusAllowed = holder && (['approved','active','approved_pending_mou'].includes(holder.status) || (assignedPhone && holder.status === 'inactive'));
    if ((!holder?.approved_at && !assignedPhone) || !holderStatusAllowed || holder.mou_terminated || holder.suspended_at || holder.terminated_at) {
      throw new Error('COMMUNICATIONS_FORBIDDEN');
    }
  }

  if (options.assignedPhone !== true) extension = (await loadExtension()).data;
  const systemId = extension?.communication_workspaces?.phone_system_id;
  const { data: system } = systemId
    ? await db.from('phone_systems').select('*').eq('id', systemId).maybeSingle()
    : { data: null };

  return {
    user: { id: effectiveUserId, email: profile?.email || authenticatedUser?.email },
    authenticatedUser,
    previewing: preview.previewing,
    profile,
    roles,
    db,
    extension,
    system,
  };
}

// Dec 7, 2026 (F9): the Phone tab resolved this chain once per layer
// (layout, page, panel) — auth, preview subject, profile, roles, extension
// and holder status all re-queried serially, which is why the tab took
// 10–45s. cache() collapses repeats within a request to one resolution,
// keyed by the assignedPhone variant (same pattern as
// requireProgramHolder). Authorization semantics are unchanged.
const cachedResolveCommunicationActor = cache((assignedPhone: boolean) =>
  resolveCommunicationActor({ assignedPhone }),
);

export async function requireCommunicationActor(options: { assignedPhone?: boolean } = {}) {
  return cachedResolveCommunicationActor(options.assignedPhone === true);
}
