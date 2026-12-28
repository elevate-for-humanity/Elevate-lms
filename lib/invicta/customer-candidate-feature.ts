import 'server-only';
/** Available to every authenticated customer. The candidate-lane
 * safety switch (the INVICTA_CUSTOMER_CANDIDATE_ENABLED flag and the
 * QA-owner allowlist) was removed on the owner's order (Dec 27, 2026):
 * no flag, no allowlist and no test-account mechanism stands in the
 * customer job path. Admission and execution independently verify
 * entitlement, credits and ownership of the connected workspace —
 * those checks are the gates, and they apply to every customer
 * identically. */
export function customerCandidateEnabled(ownerId:string):boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(ownerId);
}
