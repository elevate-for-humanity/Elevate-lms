import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireRole } from '@/lib/auth/require-role';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';

/** Read-only support scope; mutation APIs continue to authenticate the real actor. */
export async function careerReadContext() {
  const actorDb = await createClient();
  const session = await getVerifiedUser(actorDb);
  if (session.status === 'verification_unavailable') throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  const adminDb = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(adminDb, session.user?.id);
  if (subject.previewing) return { userId: subject.userId, previewing: true, db: adminDb, adminDb };
  const { user } = await requireRole(['student','learner','apprentice','barber_apprentice','cosmetology_apprentice','admin','super_admin','staff']);
  return { userId: user.id, previewing: false, db: actorDb, adminDb };
}
