import 'server-only';
import { requireAdminClient } from '@/lib/supabase/admin';
import { emailService } from '@/lib/notifications/email';
import { fetchPlatformOwnerTenantId } from '@/lib/platform/platform-owner';
import { isQaE2EIdentity } from '@/lib/qa/is-qa-e2e-identity';

/**
 * Platform-owner notifications for portal authentication events.
 *
 * Every portal (Admin, Learner, Apprentice, Host Shop, Program Holder,
 * Employer, Workforce, Instructor, Staff, Marketing/Store) routes sign-in and
 * sign-out through this helper so the owner is told who entered or left which
 * dashboard. Delivery is best-effort and isolated: a mail-provider failure must
 * never block or fail authentication.
 */

// The owner is resolved at runtime — platform-owner tenant first, then the
// earliest owner/admin role profile — never a hardcoded profile UUID (the
// previous literal would have silently routed alerts to nobody if the
// profile were ever recreated). Resolution failure is logged and falls back
// to the ADMIN_ALERT_EMAIL / ALERT_EMAIL_TO env chain in the caller.
const OWNER_ROLES = ['owner', 'super_admin', 'platform_admin', 'admin'];

async function resolveOwnerAlertEmail(db: {
  from: (table: string) => any;
}): Promise<string | null> {
  const tenantId = await fetchPlatformOwnerTenantId().catch(() => null);
  const attempts: Array<(query: any) => any> = [];
  if (tenantId) {
    attempts.push((q) => q.eq('tenant_id', tenantId).in('role', OWNER_ROLES));
    attempts.push((q) => q.eq('tenant_id', tenantId).ilike('role', '%admin%'));
  }
  attempts.push((q) => q.in('role', OWNER_ROLES));
  for (const apply of attempts) {
    const { data } = await apply(
      db.from('profiles').select('email').order('created_at', { ascending: true }).limit(1),
    ).maybeSingle();
    if (data?.email) return data.email as string;
  }
  console.warn(
    '[portal-auth-notify] owner profile could not be resolved by tenant/role; using alert email env fallback',
  );
  return null;
}

export type PortalKind =
  | 'Admin'
  | 'Learner'
  | 'Apprentice'
  | 'Host Shop'
  | 'Program Holder'
  | 'Employer'
  | 'Workforce'
  | 'Instructor'
  | 'Staff'
  | 'Partner'
  | 'Marketing'
  | 'Portal';

export type AuthEvent = 'signin' | 'signout';

function escapeHtml(value: string) {
  return value.replace(/[&<>"]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : '&quot;',
  );
}

/** Resolve the portal a signed-in user belongs to from their profile role. */
export async function resolvePortalKind(
  db: { from: (table: string) => any },
  userId: string,
): Promise<PortalKind> {
  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  const role = String(profile?.role || '').trim().toLowerCase();
  if (role === 'program_holder' || role === 'programholder' || role === 'site_coordinator')
    return 'Program Holder';
  if (role === 'employer' || role === 'sponsor' || role === 'recruiter') return 'Employer';
  if (role === 'workforce' || role === 'case_manager') return 'Workforce';
  if (role === 'instructor') return 'Instructor';
  if (role === 'staff') return 'Staff';
  if (role === 'partner' || role === 'partner_admin' || role === 'host_shop' || role === 'host_shop_admin')
    return 'Host Shop';
  if (role.includes('admin')) return 'Admin';
  if (role.includes('apprentice')) return 'Apprentice';
  return 'Learner';
}

export async function notifyPortalAuthEvent(input: {
  event: AuthEvent;
  portal: PortalKind;
  userId?: string | null;
  email?: string | null;
  name?: string | null;
  extra?: Record<string, string | null | undefined>;
}): Promise<void> {
  try {
    // Disposable QA identities exercise real auth without staff notifications.
    if (isQaE2EIdentity(input.email)) return;

    const db = await requireAdminClient();
    const ownerEmail = await resolveOwnerAlertEmail(db);
    const to =
      ownerEmail || process.env.ADMIN_ALERT_EMAIL || process.env.ALERT_EMAIL_TO || '';
    if (!to) return;

    let displayName = input.name?.trim() || input.email?.trim() || 'Portal user';
    if (!input.name && input.userId) {
      const { data: profile } = await db
        .from('profiles')
        .select('full_name,email')
        .eq('id', input.userId)
        .maybeSingle();
      displayName = profile?.full_name || profile?.email || displayName;
    }

    const at = new Date().toISOString();
    const verb = input.event === 'signin' ? 'signed in to' : 'signed out of';
    const label = input.event === 'signin' ? 'sign-in' : 'sign-out';
    const detail = Object.entries(input.extra || {})
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}: ${value}`)
      .join(', ');

    await emailService.send({
      to,
      subject: `${input.portal} portal ${label}: ${displayName}`,
      text: `${displayName} ${verb} the ${input.portal} portal at ${at}.${detail ? ` (${detail})` : ''}`,
      html: `<p><strong>${escapeHtml(displayName)}</strong> ${verb} the ${escapeHtml(
        input.portal,
      )} portal.</p>${detail ? `<p>${escapeHtml(detail)}</p>` : ''}<p>Time: ${at}</p>`,
    });
  } catch {
    // Authentication already succeeded; monitoring is best-effort and isolated.
  }
}
