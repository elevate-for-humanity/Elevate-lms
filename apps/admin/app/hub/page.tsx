import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import HubClient, { type HubLearnerOption } from './HubClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Learner Hub | Admin' };

/**
 * /hub — Learner Hub.
 *
 * The components/hub set (cohort overview, per-learner enrollment state,
 * progress & compliance, credentials, automation feed) was built as one
 * hub with no route anywhere. Its home is Admin: the cohort and automation
 * views are cross-learner staff data, and the per-learner panels take a
 * userId — here the staff member picks the learner. The learner picker is
 * fed from real enrollments (most recent first).
 */
export default async function LearnerHubPage() {
  const auth = await requireRole(['admin', 'super_admin', 'staff']);
  const db = await getAuthorizedAdminDataClient(auth);

  const { data: enrollmentRows } = await db
    .from('program_enrollments')
    .select('user_id, created_at')
    .not('user_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(300);

  const userIds: string[] = [];
  for (const row of enrollmentRows ?? []) {
    const id = (row as { user_id?: string | null }).user_id;
    if (id && !userIds.includes(id)) userIds.push(id);
    if (userIds.length >= 100) break;
  }

  let learners: HubLearnerOption[] = userIds.map((id) => ({ id, label: id }));
  if (userIds.length > 0) {
    const { data: profiles } = await db
      .from('profiles')
      .select('id, full_name, email')
      .in('id', userIds);
    if (profiles && profiles.length > 0) {
      const byId = new Map<string, string>(
        profiles.map((p: { id: string; full_name?: string | null; email?: string | null }) => [
          p.id,
          String(p.full_name || p.email || p.id),
        ]),
      );
      learners = userIds.map((id) => ({ id, label: byId.get(id) ?? id }));
    }
  }

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Learner Hub</h1>
        <p className="mt-1 text-sm text-slate-600">
          One place for a learner&apos;s enrollment state, progress and compliance, and credentials
          — plus cohort overview and the live automation feed.
        </p>
      </div>
      <HubClient learners={learners} />
    </div>
  );
}
