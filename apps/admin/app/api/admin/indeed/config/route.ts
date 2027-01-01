import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getIndeedEmployerConfig, INDEED_EMPLOYER_HOME_URL, INDEED_POST_JOB_URL } from '@/lib/jobs/indeed-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/indeed/config
 * Readiness for the Indeed employer connection: reports whether the
 * employer account email is configured in the vault (no value is exposed).
 * Mirrors the social-media google-config readiness route. Indeed has no
 * posting API on this account tier — posting happens in the employer
 * account; this surface deep-links there and tracks the postings.
 */
export async function GET(request: NextRequest) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const config = await getIndeedEmployerConfig();

  return NextResponse.json({
    provider: 'indeed',
    service: 'admin',
    ready: config.ready,
    employerEmail: {
      configured: Boolean(config.employerEmail.value),
      source: config.employerEmail.key,
    },
    employerHomeUrl: INDEED_EMPLOYER_HOME_URL,
    postJobUrl: INDEED_POST_JOB_URL,
    mechanism:
      'Indeed offers no open posting API for this account tier. Postings are created in the Indeed employer account; the Admin Jobs page tracks each posting and links to its live Indeed URL.',
    checkedAt: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
