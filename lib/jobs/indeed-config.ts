import { getSecret } from '@/lib/secrets';

// The Indeed employer account for our own company hiring (2Exclusive
// Platinum Cleaning) is identified by the email the account was created
// under. Indeed offers no open posting API on this account tier: postings
// are created inside the Indeed employer account, and the Admin Jobs
// surface (apps/admin/app/jobs/indeed) tracks each posting as a record and
// deep-links into that account. This resolver is the single place the
// account identity is read from — the vault (platform_secrets,
// scope 'runtime') via getSecret, never from plaintext settings.
export const INDEED_EMPLOYER_EMAIL_KEY = 'INDEED_EMPLOYER_EMAIL';

/** Indeed employer dashboard (sign-in lands here once the account exists). */
export const INDEED_EMPLOYER_HOME_URL = 'https://employers.indeed.com/';

/** Indeed's own "post a job" flow inside the employer account. */
export const INDEED_POST_JOB_URL = 'https://employers.indeed.com/p#post-job';

/** Resolve the Indeed employer account email without treating it as a secret value to display in APIs. */
export async function getIndeedEmployerConfig() {
  const value = (await getSecret(INDEED_EMPLOYER_EMAIL_KEY))?.trim() || '';

  return {
    employerEmail: { key: value ? INDEED_EMPLOYER_EMAIL_KEY : null, value },
    ready: Boolean(value),
  };
}
