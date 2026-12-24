/**
 * Course shell scan — the NO-SHELLS RULE's detection producer.
 *
 * Scans the canonical course store (courses + course_lessons, the store the
 * learner player renders) with lib/course-integrity/shell-detector.mjs and
 * files ONE PARIS repair per shell course — plus one per student-facing
 * shell lesson inside an otherwise-live course — through the same repair
 * machinery the course monitor uses (paris_code_repairs, fingerprint-keyed,
 * resolution=ignore-duplicates, receipt read back before it is believed).
 *
 * Owner contract (Dec 24, 2026): course-integrity defects are detected and
 * repaired by the system — a student must never be the first to discover a
 * shell. This scan is a detection producer only: it never writes lesson
 * content, never approves or publishes anything, and never touches student
 * progress. Build-out happens through the Course Builder machinery
 * (ELLIE's queue) under the filed repairs.
 *
 * Wiring: run from the queue drain / course-monitor cadence with the same
 * service-role headers the paris-course-monitor uses. Policy gate mirrors
 * requestParisRepairReceipt: when the PARIS autopilot policy is disabled,
 * the scan reports its findings and files nothing.
 */
import { pathToFileURL } from 'node:url';
import {
  classifyCourseShell,
  shellRepairFingerprint,
  shellRepairGoal,
} from '../../lib/course-integrity/shell-detector.mjs';

const REST_BASE = 'https://cuxzzpsyufcewtmicszk.supabase.co/rest/v1';
const RPC_TIMEOUT_MS = 30_000;

async function readJson(request, url, headers, label) {
  const response = await request(url, { headers, signal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
  if (!response.ok) throw Error(`${label}_HTTP_${response.status}`);
  const body = await response.json();
  return Array.isArray(body) ? body : [];
}

/** Pure: turn scan rows into the repair requests the scan would file. */
export function planShellRepairs(courses, lessonsByCourse) {
  const planned = [];
  for (const course of courses) {
    if (course?.status === 'archived') continue;
    const lessons = lessonsByCourse.get(course.id) ?? [];
    const verdict = classifyCourseShell(course, lessons);
    if (!verdict.shell) continue;
    if (verdict.kind === 'contains_shell_lessons' && verdict.studentFacing) {
      for (const shellLesson of verdict.shellLessons) {
        const row = lessons.find((l) => l.id === shellLesson.id);
        if (row?.approved && row?.is_published) {
          planned.push({
            fingerprint: shellRepairFingerprint(verdict, course, shellLesson),
            goal: shellRepairGoal(verdict, course, shellLesson),
            courseId: course.id,
            lessonId: shellLesson.id,
            kind: 'student_facing_shell_lesson',
          });
        }
      }
      continue;
    }
    planned.push({
      fingerprint: shellRepairFingerprint(verdict, course),
      goal: shellRepairGoal(verdict, course),
      courseId: course.id,
      lessonId: null,
      kind: verdict.kind,
    });
  }
  return planned;
}

export async function fileShellRepair({ request, headers, actorId, planned }) {
  const saved = await request(`${REST_BASE}/paris_code_repairs?on_conflict=fingerprint`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
    body: JSON.stringify({
      actor_id: actorId,
      fingerprint: planned.fingerprint,
      status: 'queued',
      goal: planned.goal,
    }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!saved.ok) throw Error(`SHELL_REPAIR_REQUEST_HTTP_${saved.status}`);
  const receipts = await readJson(
    request,
    `${REST_BASE}/paris_code_repairs?select=id,status&fingerprint=eq.${encodeURIComponent(planned.fingerprint)}`,
    headers,
    'SHELL_REPAIR_RECEIPT_READ',
  );
  const receipt = receipts[0] ?? null;
  if (!receipt) throw Error(`SHELL_REPAIR_RECEIPT_MISSING_${planned.fingerprint}`);
  return receipt;
}

export async function scanCourseShells({ request, headers, now = new Date() } = {}) {
  const policyRows = await readJson(
    request,
    `${REST_BASE}/paris_autopilot_policy?select=enabled,actor_id&id=eq.true`,
    headers,
    'PARIS_REPAIR_POLICY_READ',
  );
  const policy = policyRows[0] ?? null;

  const courses = await readJson(
    request,
    `${REST_BASE}/courses?select=id,title,status,total_lessons&status=neq.archived`,
    headers,
    'SHELL_SCAN_COURSES_READ',
  );
  const lessons = await readJson(
    request,
    `${REST_BASE}/course_lessons?select=id,course_id,slug,title,content_json,quiz_questions,activities,approved,is_published`,
    headers,
    'SHELL_SCAN_LESSONS_READ',
  );
  const lessonsByCourse = new Map();
  for (const lesson of lessons) {
    const bucket = lessonsByCourse.get(lesson.course_id) ?? [];
    bucket.push(lesson);
    lessonsByCourse.set(lesson.course_id, bucket);
  }

  const planned = planShellRepairs(courses, lessonsByCourse);
  const filed = [];
  if (policy?.enabled && policy?.actor_id) {
    for (const item of planned) {
      const receipt = await fileShellRepair({ request, headers, actorId: policy.actor_id, planned: item });
      filed.push({ ...item, repairId: receipt.id, repairStatus: receipt.status });
    }
  }
  return {
    checkedAt: now.toISOString(),
    coursesScanned: courses.length,
    planned,
    filed,
    policyEnabled: Boolean(policy?.enabled && policy?.actor_id),
  };
}

/**
 * Cadence entrypoint (gate train landing, Dec 24, 2026): invoked by the
 * PARIS course-supervision workflow on its 5-minute cadence with the
 * monitor's service-role headers, so shell detection runs continuously
 * instead of waiting for a student to find a shell.
 */
export async function runCourseShellScan({ request = fetch, env = process.env, now = new Date() } = {}) {
  if (env.GITHUB_REPOSITORY !== 'elevate-for-humanity/Elevate-lms' || !env.SUPABASE_SERVICE_ROLE_KEY)
    throw Error('SHELL_SCAN_AUTHORITY_REQUIRED');
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY,
  };
  return scanCourseShells({ request, headers, now });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await runCourseShellScan()));
