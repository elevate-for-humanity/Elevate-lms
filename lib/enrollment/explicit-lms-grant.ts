// A state label is useful for routing, but is never proof of a grant.
// A stale "active" state must not override a suspension on the same row.
const blocked = new Set(['paused','withdrawn','revoked','rejected','suspended','canceled','cancelled','refunded','blocked','denied']);
export type LmsGrant = {
  accessGrantedAt: string | null;
  status: string | null;
  enrollmentState: string | null;
  accessStatus?: string | null;
  accessHeld?: boolean;
};
export function hasExplicitLmsGrant(row: LmsGrant | null): boolean {
  if (!row?.accessGrantedAt || row.accessHeld) return false;
  return ![row.status, row.enrollmentState, row.accessStatus]
    .some(value => blocked.has(String(value ?? '').trim().toLowerCase()));
}
