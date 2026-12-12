/**
 * QA identity selection for the authenticated E2E specs.
 *
 * Two provisioning modes exist:
 *
 * - Isolated QA (the desktop-chrome workflow): every job provisions one
 *   identity per role whose address embeds the job's QA_PORTAL_E2E_RUN_ID
 *   (`qa-portal-e2e-<run>-<attempt>-<shard>-<role>@qa.invalid`, or the
 *   `qa-e2e-<run>-<attempt>-<shard>-<role>@qa.invalid` variant), so
 *   concurrent runs, attempts and shards never share an account. The
 *   provisioning lives in scripts/qa/provision-learner-program-holder-e2e.mjs
 *   and in the workflow's per-job identity env (run 47610241242's shard-4
 *   job env shows TEST_STUDENT_EMAIL=qa-portal-e2e-47610241242-1-4-learner
 *   alongside QA_PORTAL_E2E_RUN_ID=47610241242-1-4). Within a job the config
 *   runs workers: 1 and Playwright gives every test a fresh context, so
 *   sessions are already separated per test; the run/shard key in the
 *   address is the isolation boundary between jobs.
 * - Production acceptance (the registered-apprenticeship and
 *   student-career workflows): dedicated static production QA accounts,
 *   deliberately shared, gated by
 *   scripts/qa/require-portal-e2e-identities.mjs. QA_PORTAL_E2E_RUN_ID is
 *   not set in those workflows.
 *
 * provisionedIdentity() centralizes selection so every spec resolves its
 * identity the same way: an identity counts as provisioned only when it is
 * present AND — in isolated-QA mode — actually embeds this job's run id.
 * A stale or static address leaking into an isolated-QA job would
 * otherwise run the spec against an account another run may be using (the
 * cross-run contention class, inventory L8); the spec then takes its
 * existing not-provisioned path instead of signing in as the wrong run.
 * Outside isolated-QA mode the run-id check is inert, so production
 * acceptance and local runs are unaffected.
 */
export function provisionedIdentity(
  email: string | undefined,
  password: string | undefined,
): { email: string; password: string } | null {
  if (!email || !password) return null;
  const runId = process.env.QA_PORTAL_E2E_RUN_ID;
  if (runId && !email.includes(runId)) return null;
  return { email, password };
}
