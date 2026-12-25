/** Return only the run-owned or explicitly attested fictional WorkOne subject. */
export function workoneFixtureEmail(env: Record<string, string | undefined>): string {
  const production = env.PORTAL_E2E_SECRET_SCOPE === 'production';
  const runId = env.QA_PORTAL_E2E_RUN_ID;
  const email = production
    ? env.E2E_WORKONE_PARTICIPANT_EMAIL?.trim().toLowerCase()
    : runId ? `qa-portal-e2e-${runId}-participant@qa.invalid` : undefined;
  if (!email || !/^[a-z0-9][a-z0-9._+-]*@qa\.invalid$/.test(email)) {
    throw new Error('An explicitly assigned fictional WorkOne QA participant is required before opening records.');
  }
  return email;
}
