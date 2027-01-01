import { createClient } from '@supabase/supabase-js';
import { UltimateReleaseService } from '../../lib/ultimate-course-builder/release/release-service';
import { publishApprovedCourses, startApprovedSuccessors } from './approved-course-publication.mjs';

async function main() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('COURSE_PUBLICATION_AUTH_REQUIRED');
  const db = createClient('https://cuxzzpsyufcewtmicszk.supabase.co', key,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: builds, error } = await db.from('ultimate_course_builds')
    .select('id,course_id,status,profile').eq('status', 'built');
  if (error) throw error;
  const { data: activeJobs, error: jobError } = await db.from('ultimate_build_jobs')
    .select('build_id').eq('status', 'running');
  if (jobError) throw jobError;
  const active = new Set((activeJobs ?? []).map(job => job.build_id));
  const release = new UltimateReleaseService(db);
  const results = await publishApprovedCourses({
    builds: (builds ?? []).map(build => ({ ...build, activeJob: active.has(build.id) })),
    publish: (id: string, actor: string) => release.publish(id, actor),
    verify: async (build: any) => {
      const [course, version] = await Promise.all([
        db.from('courses').select('status,is_active,total_lessons').eq('id', build.course_id).single(),
        // Existence check only: a build can accumulate released versions
        // (a rollback re-releases under the same build_id), so maybeSingle()
        // would die with PGRST116 on a legitimately multi-row set.
        db.from('ultimate_release_versions').select('id,course_id').eq('build_id', build.id).eq('course_id', build.course_id).eq('status', 'released').limit(1),
      ]);
      if (course.error || version.error) throw course.error ?? version.error;
      return course.data?.status === 'published' && course.data.is_active === true &&
        course.data.total_lessons === build.profile.competencies.length && (version.data?.length ?? 0) > 0;
    },
    acknowledge: async (build: any) => {
      // The release is durable before clearing the owner-review queue wait.
      const b = await db.from('ultimate_course_builds').update({ status: 'published', updated_at: new Date().toISOString() })
        .eq('id', build.id).eq('status', 'built');
      if (b.error) throw b.error;
      const j = await db.from('ultimate_build_jobs').update({ status: 'completed', last_error: null, updated_at: new Date().toISOString() })
        .eq('build_id', build.id).eq('status', 'failed').eq('last_error', 'OWNER_COURSE_REVIEW_REQUIRED');
      if (j.error) throw j.error;
    },
  });
  const pending = await db.from('ultimate_course_builds').select('id,status,profile').eq('status', 'blocked');
  if (pending.error) throw pending.error;
  const successors = [];
  for (const build of pending.data ?? []) {
    if (!build.profile?.releaseAuthorization?.startAfterCourseId) continue;
    // A build accumulates one course_build job per execution attempt, and
    // only the waiting failed job can start a successor — scope to it. The
    // unscoped maybeSingle() died with PGRST116 (5 rows) on the Prestige
    // Barber build's job history, killing every publication run. Fetch at
    // most two so a genuinely ambiguous waiting state surfaces a named
    // error instead of a PostgREST row-count failure.
    const jobs = await db.from('ultimate_build_jobs').select('id,status,last_error,execution_generation')
      .eq('build_id', build.id).eq('job_type', 'course_build')
      .eq('status', 'failed').eq('last_error', 'WAITING_FOR_CORRECTED_COMPLETE_LESSON_WORKER')
      .order('execution_generation', { ascending: false }).order('created_at', { ascending: false })
      .limit(2);
    if (jobs.error) throw jobs.error;
    if ((jobs.data ?? []).length > 1) throw new Error('SUCCESSOR_JOB_AMBIGUOUS');
    successors.push({ ...build, job: jobs.data?.[0] ?? null });
  }
  const started = await startApprovedSuccessors({
    builds: successors,
    dependencyReleased: async (id: string) => {
      const [course, version] = await Promise.all([
        db.from('courses').select('status,is_active').eq('id', id).single(),
        // Existence check only: a course can hold several released versions
        // (one per releasing build), so maybeSingle() would die with
        // PGRST116 on a legitimately multi-row set.
        db.from('ultimate_release_versions').select('id').eq('course_id', id).eq('status', 'released').limit(1),
      ]);
      if (course.error || version.error) throw course.error ?? version.error;
      return course.data?.status === 'published' && course.data?.is_active === true && (version.data?.length ?? 0) > 0;
    },
    enqueue: async (build: any) => {
      const now = new Date().toISOString();
      const job = await db.from('ultimate_build_jobs').update({ status: 'queued', last_error: null, attempts: 0,
        execution_generation: build.job.execution_generation + 1, available_at: now, lease_owner: null, lease_expires_at: null, updated_at: now })
        .eq('id', build.job.id).eq('status', 'failed').eq('execution_generation', build.job.execution_generation)
        .eq('last_error', 'WAITING_FOR_CORRECTED_COMPLETE_LESSON_WORKER').select('id');
      if (job.error || job.data?.length !== 1) throw job.error ?? new Error('SUCCESSOR_JOB_CHANGED');
      const b = await db.from('ultimate_course_builds').update({ status: 'queued', updated_at: now })
        .eq('id', build.id).eq('status', 'blocked');
      if (b.error) throw b.error;
    },
  });
  console.log(JSON.stringify({ publications: results, successors: started }));
}
// PostgREST/Supabase failures are thrown as plain objects, not Errors; the
// old handler discarded their message/code and printed only a constant, so
// this workflow failed blind for weeks. Always surface the structured
// detail (PostgREST errors carry no credentials) so a failed run names its
// own blocker.
main().catch(error => {
  if (error instanceof Error) {
    console.error(error.message);
  } else {
    const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
    console.error(JSON.stringify({
      error: 'COURSE_PUBLICATION_FAILED',
      message: typeof e.message === 'string' ? e.message : null,
      code: typeof e.code === 'string' ? e.code : null,
      details: typeof e.details === 'string' ? e.details : null,
      hint: typeof e.hint === 'string' ? e.hint : null,
    }));
  }
  process.exitCode = 1;
});
