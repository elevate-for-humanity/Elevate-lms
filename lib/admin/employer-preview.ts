import { cookies } from 'next/headers';
import { requireAdminClient } from '@/lib/supabase/admin';
import { verifyPortalPreviewHandoff } from './portal-preview-handoff';
import { EMPLOYER_PREVIEW_SESSION_COOKIE } from './employer-preview-cookie';

export { EMPLOYER_PREVIEW_SESSION_COOKIE } from './employer-preview-cookie';

const ADMIN_ROLES = new Set(['admin', 'super_admin']);

/**
 * Resolve the admin's selected-employer preview for the Employer portal.
 *
 * The Employer portal had NO binding mechanism at all: its layout
 * redirected every admin session back to the admin employers directory,
 * so the portal could never be entered for support or review (verified
 * across 7 attempts and 3 employers in the Dec 7, 2026 sweep). This
 * mirrors the Host Shop preview (lib/admin/host-shop-preview.ts): a
 * signed, short-lived handoff cookie naming the actor and the selected
 * employer, re-verified against live records on every read.
 *
 * Unlike host shops, a pending (not yet approved) employer CAN be
 * previewed: reviewing an employer's setup before approval is a primary
 * reason an admin opens this portal. The employer record must exist;
 * its approval state travels with the record and the portal shows it.
 */
export async function resolveEmployerAdminPreview() {
  const cookieStore = await cookies();
  const token = cookieStore.get(EMPLOYER_PREVIEW_SESSION_COOKIE)?.value || '';
  const handoff = verifyPortalPreviewHandoff(token);
  if (!handoff) return null;

  const db = await requireAdminClient();
  const [{ data: actor }, { data: employer }] = await Promise.all([
    db
      .from('profiles')
      .select('id,role,email,is_active,suspended')
      .eq('id', handoff.actorId)
      .maybeSingle(),
    db.from('employers').select('id').eq('id', handoff.targetId).maybeSingle(),
  ]);

  if (
    !actor?.id ||
    actor.is_active === false ||
    actor.suspended === true ||
    !ADMIN_ROLES.has(String(actor.role || '')) ||
    !employer?.id
  )
    return null;

  return {
    actorId: actor.id as string,
    actorEmail: (actor.email as string | null) || '',
    actorRole: String(actor.role || 'admin'),
    employerId: employer.id as string,
  };
}
