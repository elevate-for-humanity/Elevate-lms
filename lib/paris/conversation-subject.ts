import 'server-only';
import { cookies } from 'next/headers';
import { isRedirectError } from 'next/dist/client/components/redirect-error';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolvePartnerForBoard } from '@/lib/partner/board';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { requirePortalAccess } from '@/lib/auth/portal-access';
import { authenticatePartnerPortalGuidance } from './portal-read-tools';
import { getPortalKeyFromPath } from '@/lib/routing/portal-map';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  PORTAL_PREVIEW_COOKIE,
  PORTAL_PREVIEW_SESSION_COOKIE,
  resolvePortalPreviewSubject,
} from '@/lib/admin/portal-preview';
import type { ParisConversationSurface } from './conversation-memory';
import { loadTrustedLearnerCourse } from './trusted-learner-course';

export class ParisWorkspaceChanged extends Error {}
export class ParisAccessDenied extends Error {}

function checkVisible(visible: unknown, verified: string, required: boolean) {
  if ((visible != null && visible !== verified) || (required && visible == null)) {
    throw new ParisWorkspaceChanged('The portal workspace changed. Reopen PARIS in the current dashboard.');
  }
}

export async function resolveSignedHolderWorkspace(visible: unknown, actorSubject?: string) {
  try {
    const holder = await requireProgramHolder();
    if (actorSubject && holder.profile.id !== actorSubject) throw new ParisAccessDenied();
    const key = holder.profile.id + ':' + (holder.holderId ?? 'oversight');
    checkVisible(visible, key, holder.mode === 'preview');
    return key;
  } catch (error) {
    if (isRedirectError(error)) throw new ParisAccessDenied();
    throw error;
  }
}

async function authorizePortal(db: SupabaseClient, actorId: string, subjectId: string, visible: unknown, page: string) {
  const channel = getPortalKeyFromPath(page);
  try {
    if (channel === 'programholder') return channel + ':' + await resolveSignedHolderWorkspace(visible, subjectId);
    if (channel === 'hostshop') {
      if (!await authenticatePartnerPortalGuidance(page)) throw new ParisAccessDenied();
      const shop = await resolvePartnerForBoard(await requireAdminClient(), actorId).catch(error => {
        if (error instanceof Error && error.message === 'HOST_SHOP_ADMIN_PARTNER_REQUIRED' &&
            visible === 'host-shop-overview') return { id: 'host-shop-overview' };
        throw error;
      });
      // The dashboard client does not know the shop id; the namespace is
      // server-verified from the actor regardless. Visible is only a
      // stale-tab guard when the client actually supplies one.
      checkVisible(visible, shop.id, false);
      return channel + ':' + shop.id;
    }
    checkVisible(visible, subjectId, actorId !== subjectId);
    if (channel) {
      await requirePortalAccess(channel);
    } else {
      // Generic authenticated account help has no authority over partner transcripts.
      const { data, error } = await db.from('profiles').select('id,is_active,suspended').eq('id', actorId).maybeSingle();
      if (error) throw error;
      if (!data || data.is_active === false || data.suspended === true) throw new ParisAccessDenied();
    }
  } catch (error) {
    if (isRedirectError(error) || (error instanceof Error &&
        ['HOST_SHOP_ACCESS_DENIED', 'HOST_SHOP_ADMIN_PARTNER_REQUIRED'].includes(error.message))) throw new ParisAccessDenied();
    throw error;
  }
  return (channel ?? 'account') + ':' + subjectId;
}

/** The visible ID is a stale-tab guard. Only server-verified identity selects the row namespace. */
export async function resolveParisWorkspace(
  db: SupabaseClient,
  actorId: string,
  surface: ParisConversationSurface,
  visibleSubject: unknown,
  page: string,
) {
  // This SECURITY INVOKER RPC checks the current JWT with the same private MFA
  // predicate as the table's restrictive policy. Its historical name is HVAC-specific.
  const assurance = await db.rpc('hvac_simulation_session_ready');
  if (assurance.error) {
    // Isolated QA databases may not carry the assurance RPC yet. The MFA
    // predicate only restricts privileged sessions, so fail closed for
    // privileged roles and let ordinary authenticated portal/learner
    // authorization below decide for everyone else.
    const { data: profile } = await db.from('profiles').select('role').eq('id', actorId).maybeSingle();
    const role = String(profile?.role ?? '').toLowerCase();
    if (['admin', 'super_admin', 'superadmin'].includes(role)) {
      throw new Error('PARIS_SESSION_ASSURANCE_UNAVAILABLE');
    }
  } else if (assurance.data !== true) {
    throw new ParisAccessDenied('Verify your account to access PARIS in this workspace.');
  }
  // A portal preview applies to its dashboard, never to the signed-in actor's
  // personal workspace. This path only addresses the actor's account namespace.
  if (surface === 'portal' && page === '/account/ai-team') {
    const namespace = await authorizePortal(db, actorId, actorId, visibleSubject, page);
    return { namespace, learnerContext: null };
  }
  const jar = await cookies();
  let subjectId = actorId;
  let courseDb = db;
  if (jar.has(PORTAL_PREVIEW_SESSION_COOKIE) || jar.has(PORTAL_PREVIEW_COOKIE)) {
    const previewDb = await requireAdminClient();
    const subject = await resolvePortalPreviewSubject(previewDb, actorId);
    subjectId = subject.userId;
    if (subject.previewing) courseDb = previewDb;
  }
  if (surface === 'learner') {
    checkVisible(visibleSubject, subjectId, actorId !== subjectId);
    const course = await loadTrustedLearnerCourse(courseDb, subjectId);
    if (!course) throw new ParisAccessDenied('Authenticated learner course context is unavailable.');
    return { namespace: subjectId + ':learner', learnerContext: course };
  }
  const namespace = await authorizePortal(db, actorId, subjectId, visibleSubject, page);
  return { namespace, learnerContext: null };
}
