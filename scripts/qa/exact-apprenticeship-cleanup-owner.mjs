const roles = Object.freeze({ host: 'host_shop', apprentice: 'apprentice', approver: 'admin' });

const validRunId = (id) => typeof id === 'string' && /^[0-9]+(?:-[a-z0-9]+)*$/.test(id);

export function requireApprenticeshipQaRunId(env) {
  const id = env.QA_PORTAL_E2E_RUN_ID || env.GITHUB_RUN_ID;
  if (!validRunId(id)) throw new Error('Set QA_PORTAL_E2E_RUN_ID to the same unique run ID for provision and cleanup');
  return id;
}

export async function attestApprenticeshipCleanupOwner({ state, expectedRunId, getUser, proveDeleted = async () => false }) {
  if (!validRunId(expectedRunId)
      || state?.runId !== expectedRunId || state.marker !== `qa-e2e-${expectedRunId}`) {
    throw new Error('QA cleanup receipt does not match this exact execution');
  }
  // A partial receipt without the identities that anchor its resources is
  // incomplete, not evidence that those resources can be safely deleted.
  if ((state.partnerId || state.shopId || state.hostShopId) && !state.host
      || (state.enrollmentId || state.placementId) && !state.apprentice) {
    throw new Error('QA cleanup receipt is missing its resource owner');
  }
  const seen = new Set();
  const retired = new Set();
  for (const [kind, role] of Object.entries(roles)) {
    const receipt = state[kind];
    if (receipt == null) continue;
    const email = `${state.marker}-${kind}@qa.invalid`;
    if (typeof receipt.id !== 'string' || !receipt.id || seen.has(receipt.id) || receipt.email !== email) {
      throw new Error('QA cleanup receipt identity mismatch');
    }
    seen.add(receipt.id);
    const { data, error } = await getUser(receipt.id);
    const auth = data?.user;
    const providerConfirmsAbsent = error?.code === 'user_not_found' && error.status === 404;
    if ((providerConfirmsAbsent || (!error && auth?.id === receipt.id && auth.deleted_at))
        && await proveDeleted(receipt.id)) {
      retired.add(receipt.id);
      continue;
    }
    if (error || !auth || auth.deleted_at || auth.id !== receipt.id || auth.email !== email
        || auth.app_metadata?.qa_e2e !== true || auth.app_metadata.qa_run_id !== expectedRunId
        || auth.app_metadata.role !== role) {
      throw new Error('QA cleanup could not attest the live Auth owner; reconcile before deleting');
    }
  }
  return retired;
}
