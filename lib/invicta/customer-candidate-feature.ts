import 'server-only';
/** Initial validation is restricted to explicitly authorized isolated QA
 * owners. Neither a flag alone nor an ordinary customer can enable it. */
export function customerCandidateEnabled(ownerId:string):boolean {
  return process.env.INVICTA_CUSTOMER_CANDIDATE_ENABLED==='true' &&
    /^[a-f0-9-]{36}$/i.test(ownerId) &&
    (process.env.INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS??'').split(',').map(value=>value.trim()).filter(Boolean).includes(ownerId);
}
