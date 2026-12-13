import { shouldSuppressIsolatedQaApprovalNotifications } from '@/lib/enrollment/qa-notification-safety';

/** The reserved fixture domain is only for internal test data. */
export function isFixtureEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith('@qa.invalid');
}

/** Only the local browser suite connected to the isolated QA project can submit fixtures. */
export function isAllowedIntakeEmail(email: unknown, requestUrl: string): boolean {
  if (typeof email !== 'string') return false;
  if (!isFixtureEmail(email)) return true;

  const runId = process.env.QA_PORTAL_E2E_RUN_ID;
  if (!runId || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(requestUrl).hostname)) {
    return false;
  }
  const fixture = /^(?:e2e|snags-learner|snags-apprentice)-(\d+(?:-[a-z0-9]+)*)-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}@qa\.invalid$/i.exec(email);
  return fixture?.[1] === runId && shouldSuppressIsolatedQaApprovalNotifications(email);
}
