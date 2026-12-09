import { NextResponse } from 'next/server';
import { withRuntime } from '@/lib/api/withRuntime';
import { importGovernmentJobs } from '@/lib/industry/job-feed-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Daily government job-feed import. Before this route existed, the feed was
// imported only when an admin pressed the import button in the Admin Job
// Board panel — which happened once, on 2026-11-08 — so government_job_feed
// went stale and the learner career feed's fallback cache emptied out as the
// imported postings closed. Keywords mirror the occupational roles the
// learner career matcher searches for (lib/learner/career-matches.ts).
const KEYWORDS = [
  'barber',
  'cosmetologist',
  'HVAC technician',
  'nursing assistant',
  'bookkeeper',
  'medical assistant',
  'phlebotomist',
  'truck driver',
];
const LOCATION = 'Indiana';
const LIMIT_PER_KEYWORD = 25;

export const GET = withRuntime({ cron: 'bearer' }, async () => {
  const perKeyword: Array<{
    keyword: string;
    usaJobs: number;
    careerOneStop: number;
    total: number;
  }> = [];
  const errors: Record<string, string> = {};
  let usaJobsTotal = 0;
  let careerOneStopTotal = 0;

  for (const keyword of KEYWORDS) {
    try {
      const result = await importGovernmentJobs({
        keyword,
        location: LOCATION,
        limit: LIMIT_PER_KEYWORD,
      });
      usaJobsTotal += result.imported.usaJobs;
      careerOneStopTotal += result.imported.careerOneStop;
      perKeyword.push({ keyword, ...result.imported });
      if (result.errors.usaJobs) errors[`${keyword}:usaJobs`] = result.errors.usaJobs;
      if (result.errors.careerOneStop) {
        errors[`${keyword}:careerOneStop`] = result.errors.careerOneStop;
      }
    } catch (error) {
      // One keyword's upsert failure must not starve the remaining trades.
      errors[keyword] = error instanceof Error ? error.message : String(error);
      perKeyword.push({ keyword, usaJobs: 0, careerOneStop: 0, total: 0 });
    }
  }

  const total = usaJobsTotal + careerOneStopTotal;
  // A day with no matching jobs is a success. A day where every trade hit a
  // source error is an outage: report it as one (503, success:false) so the
  // scheduler run and the cron_job_runs record cannot read as a healthy
  // import while the feed silently goes stale again.
  const everyKeywordErrored = KEYWORDS.every(
    (keyword) =>
      errors[keyword] || errors[`${keyword}:usaJobs`] || errors[`${keyword}:careerOneStop`],
  );
  const outage = total === 0 && everyKeywordErrored;
  return NextResponse.json(
    {
      success: !outage,
      location: LOCATION,
      imported: {
        usaJobs: usaJobsTotal,
        careerOneStop: careerOneStopTotal,
        total,
      },
      perKeyword,
      errors,
    },
    { status: outage ? 503 : 200 },
  );
});
