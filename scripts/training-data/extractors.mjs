// Extractors: turn the platform's own successful work into candidate pairs.
//
// Success evidence is the quality bar — a candidate exists only when the
// work demonstrably landed, published, or completed:
// - git commits: reachable from main (landed) with a substantive diff.
// - website_publications: a row exists only for a published site.
// - courses/course_lessons: status='published' / is_published=true.
// - studio_runs: status='completed' with verified steps.
// - course_production_runs: state completed with a valid artifact.
// - paris_code_repairs: status with a release_sha proving the fix landed.
//   (At first harvest, zero repairs carried a release_sha — the extractor
//   returns zero candidates and the manifest says so. It lights up on its
//   own when genuine repairs start landing with SHAs.)
// - invicta jobs: state='completed' only.
//
// Extractors emit RAW candidates; core.gatePairs owns scrub/dedupe/split.
import { execFileSync } from 'node:child_process';

// ---------- git ----------

const CHURN_SUBJECT = /\b(trigger|deploy token|bump|version bump|lockfile|chore\(release\)|wip\b|tmp\b|test commit|snapshot sync)/i;
const GENERATED_PATH = /(?:^|\/)(?:node_modules|dist|\.next|out|coverage)\//;
const LOCK_PATH = /(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/;

export function isSubstantiveCommit(subject, files) {
  if (!subject || CHURN_SUBJECT.test(subject)) return false;
  const substantive = files.filter(
    (f) => !GENERATED_PATH.test(f.path) && !LOCK_PATH.test(f.path) && /\.(ts|tsx|js|jsx|mjs|cjs|sql|md|py|json)$/.test(f.path),
  );
  return substantive.length > 0;
}

export function gitCandidates(repoPath, { limit = 4000, since = null } = {}) {
  const args = ['-C', repoPath, 'log', 'main', '--no-merges', '--format=%H%x1f%cI%x1f%s%x1f%b%x1e', `--max-count=${limit}`];
  if (since) args.push(`--since=${since}`);
  const log = execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
  const candidates = [];
  for (const record of log.split('\x1e')) {
    const trimmed = record.trim();
    if (!trimmed) continue;
    const [sha, date, subject, body = ''] = trimmed.split('\x1f');
    let diff;
    try {
      diff = execFileSync(
        'git',
        ['-C', repoPath, 'show', '--format=', '--no-ext-diff', '--unified=3', sha],
        { maxBuffer: 64 * 1024 * 1024 },
      ).toString('utf8');
    } catch {
      // A diff too large to read into memory can never become a pair: the
      // size gates reject any output over maxOutputChars. Skip the commit
      // instead of aborting the whole sweep on one oversized diff (the
      // full-history run died exactly here, on a >16 MiB deploy-manifest
      // diff, before this guard existed).
      continue;
    }
    const files = [...diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map((m) => ({ path: m[2] }));
    if (!isSubstantiveCommit(subject, files)) continue;
    // Strip lockfile/generated hunks from the kept diff.
    const keptDiff = diff
      .split(/^diff --git /m)
      .filter((chunk) => chunk && !LOCK_PATH.test(chunk.split('\n')[0]) && !GENERATED_PATH.test(chunk.split('\n')[0]))
      .map((chunk) => `diff --git ${chunk}`)
      .join('');
    candidates.push({
      instruction: [subject, body].filter(Boolean).join('\n\n'),
      input: `Files changed:\n${files.map((f) => f.path).join('\n')}`,
      output: keptDiff,
      source_type: 'git_commit',
      source_id: sha,
      outcome_evidence: { commit_sha: sha, landed_on: 'main' },
      created_at: date,
    });
  }
  return candidates;
}

// ---------- Supabase (PostgREST, service role from env) ----------

async function pg(env, path) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) throw new Error(`postgrest ${path} -> ${res.status}`);
  return res.json();
}

export async function supabaseCandidates(env) {
  const candidates = [];

  const pubs = await pg(env, 'website_publications?select=website_id,subdomain,site_name,site_config,published_at');
  for (const row of pubs) {
    if (/^verify-/.test(row.subdomain || '')) continue; // test fixtures, counted by caller via census
    candidates.push({
      instruction: `Build and publish the website "${row.site_name}" (${row.subdomain}).`,
      input: `Site name: ${row.site_name}\nSubdomain: ${row.subdomain}`,
      output: JSON.stringify(row.site_config, null, 2),
      source_type: 'website_publication',
      source_id: row.website_id,
      outcome_evidence: { publication_id: row.website_id, subdomain: row.subdomain },
      created_at: row.published_at,
    });
  }

  const courses = await pg(env, "courses?select=id,slug,title,description,learning_outcomes,published_at&status=eq.published");
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const lessons = await pg(
    env,
    'course_lessons?select=id,course_id,title,learning_objectives,key_terms,script_text,content,is_published&is_published=eq.true&limit=5000',
  );
  for (const lesson of lessons) {
    const course = courseById.get(lesson.course_id);
    if (!course) continue;
    const output = lesson.script_text || extractText(lesson.content);
    candidates.push({
      instruction:
        `Write the lesson "${lesson.title}" for the published course "${course.title}".` +
        (lesson.learning_objectives ? `\nLearning objectives: ${JSON.stringify(lesson.learning_objectives)}` : '') +
        (lesson.key_terms ? `\nKey terms: ${JSON.stringify(lesson.key_terms)}` : ''),
      input: `Course: ${course.title} (${course.slug})`,
      output,
      source_type: 'course_lesson',
      source_id: lesson.id,
      outcome_evidence: { course_id: course.id, course_slug: course.slug, published_at: course.published_at },
      created_at: course.published_at,
    });
  }

  const runs = await pg(env, "studio_runs?select=id,command,goal,completed_at&status=eq.completed");
  for (const run of runs) {
    const steps = await pg(
      env,
      `studio_run_steps?select=name,specialist,output,evidence&run_id=eq.${run.id}&status=eq.verified&order=ordinal`,
    );
    if (!steps.length) continue;
    candidates.push({
      instruction: run.command || run.goal || '',
      input: '',
      output: JSON.stringify({ verified_steps: steps }, null, 2),
      source_type: 'studio_run',
      source_id: run.id,
      outcome_evidence: { run_id: run.id, verified_steps: steps.length },
      created_at: run.completed_at,
    });
  }

  const repairs = await pg(
    env,
    'paris_code_repairs?select=id,fingerprint,goal,candidate,release_sha,created_at&release_sha=not.is.null',
  );
  for (const repair of repairs) {
    candidates.push({
      instruction: repair.goal || '',
      input: `Fingerprint: ${repair.fingerprint}`,
      output: JSON.stringify(repair.candidate ?? {}, null, 2),
      source_type: 'paris_repair',
      source_id: repair.id,
      outcome_evidence: { commit_sha: repair.release_sha },
      created_at: repair.created_at,
    });
  }

  const prodRuns = await pg(
    env,
    "course_production_runs?select=id,course_id,request,instructional_plan,last_valid_artifact,completed_at&state=eq.completed",
  );
  for (const run of prodRuns) {
    if (!run.last_valid_artifact) continue;
    candidates.push({
      instruction: JSON.stringify(run.request ?? run.instructional_plan ?? {}),
      input: `Course: ${run.course_id}`,
      output: JSON.stringify(run.last_valid_artifact, null, 2),
      source_type: 'course_production_run',
      source_id: run.id,
      outcome_evidence: { run_id: run.id, course_id: run.course_id },
      created_at: run.completed_at,
    });
  }

  for (const table of ['invicta_general_jobs', 'invicta_candidate_jobs']) {
    const jobs = await pg(env, `${table}?select=run_id,goal,result,updated_at&state=eq.completed`);
    for (const job of jobs) {
      candidates.push({
        instruction: job.goal || '',
        input: '',
        output: JSON.stringify(job.result ?? {}, null, 2),
        source_type: 'invicta_job',
        source_id: job.run_id,
        outcome_evidence: { run_id: job.run_id, table },
        created_at: job.updated_at,
      });
    }
  }

  return candidates;
}

function extractText(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  const parts = [];
  const walk = (node) => {
    if (!node) return;
    if (typeof node === 'string') parts.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (typeof node === 'object') {
      for (const key of ['text', 'title', 'heading', 'body', 'content', 'description']) {
        if (typeof node[key] === 'string') parts.push(node[key]);
      }
      for (const value of Object.values(node)) walk(value);
    }
  };
  walk(content);
  return parts.join('\n');
}
