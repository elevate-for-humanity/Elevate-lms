/** Shared government job-feed import: USAJobs + CareerOneStop → government_job_feed.
 *
 * Used by the admin import route (manual, POST /api/jobs/government-feed) and
 * the daily cron route (/api/cron/job-feed-import). Before this module existed
 * the import logic lived only inside the admin route, so the feed was imported
 * exactly once by hand (2026-11-08) and went stale: no scheduler ever called it.
 */
import { requireAdminClient } from '@/lib/supabase/admin';
import { getSecrets, hydrateProcessEnv } from '@/lib/secrets';
import { fetchUsaJobs, type JobRow } from '@/lib/industry/usajobs';

function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }

export async function fetchCareerOneStopJobs(keyword: string, location: string, limit: number): Promise<JobRow[]> {
  await hydrateProcessEnv();
  const secrets = await getSecrets(['CAREERONESTOP_USER_ID','CAREERONESTOP_API_KEY','CAREERONESTOP_TOKEN']);
  const userId = (secrets.CAREERONESTOP_USER_ID || process.env.CAREERONESTOP_USER_ID)?.trim();
  // The v2 jobsearch endpoint authenticates with the account TOKEN — the
  // credential the platform's own secret test verified "ok" against
  // CareerOneStop (Dec 24) — while the raw API_KEY is the v1 credential.
  // The old code preferred the API_KEY and failed hard on its 401, so the
  // source produced zero rows on every daily run while the error sat in the
  // cron result of an otherwise "successful" import. Try each stored
  // credential in order and fall through on an auth rejection (401/403);
  // any other failure still throws immediately.
  const candidates = [
    secrets.CAREERONESTOP_TOKEN,
    process.env.CAREERONESTOP_TOKEN,
    secrets.CAREERONESTOP_API_KEY,
    process.env.CAREERONESTOP_API_KEY,
  ]
    .map((value) => value?.trim())
    .filter((value, index, all): value is string => Boolean(value) && all.indexOf(value) === index);
  if (!userId || candidates.length === 0) throw new Error('CareerOneStop credentials are not configured');

  const path = [
    'https://api.careeronestop.org/v2/jobsearch',
    encodeURIComponent(userId),
    encodeURIComponent(keyword || '0'),
    encodeURIComponent(location || 'US'),
    '50',
    '0',
    '0',
    '0',
    String(Math.min(limit, 100)),
    '30',
  ].join('/');

  let response: Response | null = null;
  let lastAuthStatus = 0;
  for (const token of candidates) {
    response = await fetch(path, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) break;
    if (response.status === 401 || response.status === 403) {
      lastAuthStatus = response.status;
      response = null;
      continue;
    }
    throw new Error(`CareerOneStop returned HTTP ${response.status}`);
  }
  if (!response) throw new Error(`CareerOneStop returned HTTP ${lastAuthStatus}`);

  const payload = (await response.json()) as {
    Jobs?: Array<Record<string, unknown>>;
  };

  return (payload.Jobs ?? []).flatMap((job) => {
    const externalId = text(job.JvId);
    const title = text(job.JobTitle);
    if (!externalId || !title) return [];
    return [{
      source: 'CareerOneStop',
      external_id: externalId,
      title,
      organization: text(job.Company) || null,
      location: text(job.Location) || null,
      salary_range: null,
      job_type: null,
      remote_type: null,
      description: text(job.DescriptionSnippet) || null,
      application_url: text(job.URL) || null,
      posted_at: text(job.AcquisitionDate) || null,
      closes_at: null,
      raw_payload: job,
      imported_at: new Date().toISOString(),
      promoted_to_job_postings: false,
    }];
  });
}

export type GovernmentJobImportResult = {
  imported: { usaJobs: number; careerOneStop: number; total: number };
  errors: { usaJobs: string | null; careerOneStop: string | null };
};

/** Fetch one keyword/location from both sources and upsert into
 * government_job_feed. A failing source never blocks the other; per-source
 * errors are reported in the result. Throws only when the upsert itself
 * fails, matching the admin route's historical 500-on-upsert-error contract. */
export async function importGovernmentJobs(input: {
  keyword: string;
  location: string;
  limit: number;
}): Promise<GovernmentJobImportResult> {
  const settled = await Promise.allSettled([
    fetchUsaJobs(input.keyword, input.location, input.limit),
    fetchCareerOneStopJobs(input.keyword, input.location, input.limit),
  ]);
  const usaJobs = settled[0].status === 'fulfilled' ? settled[0].value : [];
  const careerOneStop = settled[1].status === 'fulfilled' ? settled[1].value : [];

  const rows = [...usaJobs, ...careerOneStop];
  if (rows.length) {
    const db = await requireAdminClient();
    const { error } = await db
      .from('government_job_feed')
      .upsert(rows, { onConflict: 'source,external_id' });
    if (error) throw new Error(error.message);
  }

  return {
    imported: {
      usaJobs: usaJobs.length,
      careerOneStop: careerOneStop.length,
      total: rows.length,
    },
    errors: {
      usaJobs: settled[0].status === 'rejected' ? String(settled[0].reason) : null,
      careerOneStop: settled[1].status === 'rejected' ? String(settled[1].reason) : null,
    },
  };
}

