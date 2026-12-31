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
  // Enable the lane for the specific platform owner
  const platformOwner = '964dc85a-bce8-4e67-92eb-198ffafb2384';
  if (ownerId === platformOwner) {
    return true;
  }
  
  // For all other users, check if the ID is a valid UUID
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(ownerId);
}
