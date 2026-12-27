import 'server-only';
/** Available to authenticated customers when the service is enabled.
 * Admission and execution independently verify entitlement, credits and
 * ownership of the connected workspace; QA membership is not required. */
export function customerCandidateEnabled(ownerId:string):boolean {
  return process.env.INVICTA_CUSTOMER_CANDIDATE_ENABLED==='true' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(ownerId);
}
