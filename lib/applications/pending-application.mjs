/**
 * Shared "already pending" lookup for the public organization application
 * routes (employer, staff). The program-holder route is guarded in the
 * database; these two routes had no guard at all, so a double submit (or a
 * retry after a slow response) created a second live queue row.
 *
 * A previous application blocks a new one only while it is still live
 * (pending / in review) — the same scope as the program-holder DB guard
 * (migration 20261122113131). Approved, rejected, denied, and withdrawn
 * records never block a fresh application.
 */

export const LIVE_APPLICATION_STATUSES = Object.freeze(['pending', 'in_review']);

export function isLiveApplicationStatus(status) {
  return LIVE_APPLICATION_STATUSES.includes(String(status ?? '').trim().toLowerCase());
}

/**
 * Finds the live destination-table application for an email, if one exists.
 * Returns { referenceNumber, destinationId } — the reference is the intake
 * row id the applicant was given in their confirmation email, falling back
 * to the destination row id. Returns null when nothing live exists or the
 * lookup fails (a lookup failure must not strand the applicant; the insert
 * proceeds and staff can reconcile).
 */
export async function findPendingApplication(db, { applicationType, destinationTable, email }) {
  const { data: destination, error } = await db
    .from(destinationTable)
    .select('id, status, created_at')
    .eq('email', email)
    .in('status', [...LIVE_APPLICATION_STATUSES])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !destination?.id) return null;
  const { data: intake } = await db
    .from('application_intake')
    .select('id')
    .eq('application_type', applicationType)
    .eq('destination_table', destinationTable)
    .eq('destination_id', destination.id)
    .maybeSingle();
  return { referenceNumber: intake?.id ?? destination.id, destinationId: destination.id };
}
