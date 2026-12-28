#!/usr/bin/env node
/**
 * Bookkeeping student-view walk runner — isolated QA project ONLY.
 *
 * What it does, per browser project (desktop-chrome, then android-chrome):
 *   1. Confirms the deployed QA LMS is serving the expected revision
 *      (GET /api/health must answer service 'lms', ready, and the exact
 *      EXPECTED_LMS_SHA the deploy job built).
 *   2. Provisions a disposable learner against the QA project (see below),
 *      writing the same fixture state file shape the production acceptance
 *      spec consumes.
 *   3. Runs tests/e2e/bookkeeping-workbook-persistence-qa.spec.ts with a
 *      generated Playwright config (see "Generated config" below).
 *   4. ALWAYS cleans up: the exact workbook responses, the enrollment and
 *      its trigger-derived rows, the learner's progress/course rows, the
 *      profile, and the Auth identity — then verifies each count is zero
 *      and prints the counts.
 *   5. Prints one WALK VERDICT line per project and a summary JSON under
 *      the output directory (default sva-walk-output/).
 *
 * Why provisioning is inline here instead of calling
 * scripts/qa/provision-learner-program-holder-e2e.mjs: that script's
 * provision-bookkeeping mode refuses to run anywhere except production
 * (it requires the production host plus QA_E2E_ALLOW_PRODUCTION_DISPOSABLES=1),
 * and its cleanup mode is bound to the same journal. The fixture logic is
 * therefore mirrored here for the QA host: same pre-existing-row checks
 * (seeded by scripts/qa/seed-bookkeeping-qa.mjs), same Auth identity shape
 * (app_metadata qa_e2e / qa_run_id / role), same enrollment field set —
 * with payment_status 'paid', the value the provisioner itself uses in
 * QA mode — and the same binding-checked cleanup discipline (delete only
 * rows that still match the fixture identity exactly, tolerate tables the
 * isolated QA project's minimal schema does not have, verify everything
 * is gone afterwards).
 *
 * Run-id format (per project):
 *   <github-run-id>-<github-run-attempt>-<project-index>-sva-bookkeeping
 *   project-index: 0 = desktop-chrome, 1 = android-chrome.
 * The learner email is qa-portal-e2e-<run-id>-learner@qa.invalid, the same
 * deterministic shape the repo's other QA fixtures use.
 *
 * Generated config: playwright.config.ts only admits the production
 * bookkeeping spec behind QA_BOOKKEEPING_ACCEPTANCE=1 and builds its
 * projects around local dev servers, so this runner writes a small
 * playwright.sva-qa.config.mjs into the repository root for the duration
 * of the run (deleted afterwards): the two device projects mirrored from
 * playwright.config.ts, baseURL = QA_WALK_ORIGIN, navigationTimeout
 * 45000 / actionTimeout 30000 (the Dec 24, 2026 navigation-timeout
 * lesson, same values as playwright.ci.config.ts), no webServer and no
 * global setup — the target is a deployed production build, and the
 * deploy job plus this runner's revision check warm it.
 *
 * Credentials: QA_SUPABASE_URL / QA_SUPABASE_SERVICE_ROLE_KEY only, under
 * the same hard pre-flight as scripts/qa/run-student-view-audit-ci.mjs
 * (CI only; ref must be the approved QA project and not production; key
 * accepted by the QA project's Auth health check). The production key is
 * never read. Local runs print NOT RUN and exit 3.
 *
 * Exit codes: 0 = every project PASS and cleanup verified;
 * 1 = a project failed or cleanup could not be verified;
 * 2 = pre-flight refusal; 3 = NOT RUN (not in CI).
 */

import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  BOOKKEEPING_COURSE_ID,
  BOOKKEEPING_WORKBOOK_SLUG,
} from '../../lib/lms/bookkeeping-workbook-contract.ts';

const APPROVED_QA_PROJECT_REF = 'isdgjcdabhxxozarmxta'; // elevate-lms-qa
const PRODUCTION_PROJECT_REF = 'cuxzzpsyufcewtmicszk'; // elevate (production)
const REQUIRED_VARS = ['QA_SUPABASE_URL', 'QA_SUPABASE_SERVICE_ROLE_KEY', 'QA_WALK_ORIGIN', 'EXPECTED_LMS_SHA'];

const PROJECTS = [
  { name: 'desktop-chrome', index: 0 },
  { name: 'android-chrome', index: 1 },
];
const SPEC = 'tests/e2e/bookkeeping-workbook-persistence-qa.spec.ts';
const GENERATED_CONFIG = 'playwright.sva-qa.config.mjs';
const OUTPUT_ROOT = process.env.QA_WALK_OUTPUT_DIR || 'sva-walk-output';

function refuse(message) {
  process.stderr.write(`[bookkeeping-walk-qa] REFUSING TO RUN: ${message}\n`);
  process.stderr.write('[bookkeeping-walk-qa] No learner was created. Nothing was provisioned.\n');
  process.exit(2);
}

async function preflight() {
  const inCI = process.env.CI === 'true' && process.env.GITHUB_ACTIONS === 'true';
  if (!inCI) {
    process.stdout.write(
      'BOOKKEEPING WALK: NOT RUN — this walk runs only in CI against the isolated QA ' +
        'environment (protected GitHub environment: student-view-audit-qa). ' +
        'Local runs never use a production key and never provision a learner.\n',
    );
    process.exit(3);
  }
  const missing = REQUIRED_VARS.filter((name) => !process.env[name] || !process.env[name].trim());
  if (missing.length > 0) {
    refuse(`missing required variable(s): ${missing.join(', ')}`);
  }
  let url;
  try {
    url = new URL(process.env.QA_SUPABASE_URL);
  } catch {
    refuse('QA_SUPABASE_URL is not a valid URL');
  }
  const hostMatch = url.hostname.match(/^([a-z0-9]+)\.supabase\.co$/);
  if (!hostMatch) {
    refuse(`QA_SUPABASE_URL host is not a Supabase project host: ${url.hostname}`);
  }
  const ref = hostMatch[1];
  if (ref === PRODUCTION_PROJECT_REF) {
    refuse('QA_SUPABASE_URL points at the PRODUCTION project. This walk never runs against production.');
  }
  if (ref !== APPROVED_QA_PROJECT_REF) {
    refuse(
      `QA_SUPABASE_URL project ref ${ref} is not the approved isolated QA project ` +
        `(${APPROVED_QA_PROJECT_REF}, elevate-lms-qa). Stop and report — do not substitute another project.`,
    );
  }
  let origin;
  try {
    origin = new URL(process.env.QA_WALK_ORIGIN);
  } catch {
    refuse('QA_WALK_ORIGIN is not a valid URL');
  }
  if (origin.protocol !== 'https:') {
    refuse(`QA_WALK_ORIGIN must be an https URL: ${origin.origin}`);
  }
  if (['lms.elevateforhumanity.org', 'app.elevateforhumanity.org', 'www.elevateforhumanity.org'].includes(origin.hostname)) {
    refuse(`QA_WALK_ORIGIN points at a production host (${origin.hostname}). The walk only runs against the dedicated QA deployment.`);
  }
  if (!/^[a-f0-9]{40}$/.test(process.env.EXPECTED_LMS_SHA)) {
    refuse('EXPECTED_LMS_SHA must be the full 40-character commit SHA the QA deploy built.');
  }
  let health;
  try {
    health = await fetch(`${url.origin}/auth/v1/health`, {
      headers: { apikey: process.env.QA_SUPABASE_SERVICE_ROLE_KEY },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    refuse(`QA project Auth health check could not be reached (${error.name}).`);
  }
  if (!health.ok) {
    refuse(`QA project Auth health check returned ${health.status}; the QA key was not accepted for this project.`);
  }
  process.stdout.write(
    '[bookkeeping-walk-qa] Pre-flight passed: CI confirmed, QA variables present, ' +
      'project is the approved isolated QA project (elevate-lms-qa), QA key accepted, ' +
      `walk origin ${origin.origin}.\n`,
  );
  return { supabaseOrigin: url.origin, walkOrigin: origin.origin.replace(/\/$/, '') };
}

function password() {
  return `Qa!${randomBytes(18).toString('base64url')}9x`;
}

/** Atomic private state write, mirroring scripts/qa/write-private-state.mjs. */
async function writePrivateState(filePath, state) {
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  let file;
  try {
    file = await open(tmpPath, 'wx', 0o600);
    await file.chmod(0o600);
    await file.writeFile(JSON.stringify(state, null, 2));
    await file.sync();
    await file.close();
    file = null;
    await rename(tmpPath, filePath);
  } finally {
    if (file) await file.close();
    await unlink(tmpPath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

async function must(promise, label) {
  const { data, error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
}

/** Create the disposable Auth identity, adopting only an identity this
 * exact run already created (mirrors createQaAuthUser's safety rule). */
async function createWalkLearner(db, { email, pass, runId, fullName }) {
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: pass,
    email_confirm: true,
    app_metadata: { qa_e2e: true, qa_run_id: String(runId), role: 'student' },
    user_metadata: { qa_e2e: true, qa_run_id: String(runId), full_name: fullName },
  });
  if (!error && data?.user) return data.user;
  // A timed-out create can still succeed server-side. Look the identity up
  // and adopt it only if it carries this run's QA metadata.
  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const { data: list, error: listError } = await db.auth.admin.listUsers({ page, perPage });
    if (listError) throw new Error(`create disposable learner: ${error?.message}; lookup: ${listError.message}`);
    const users = list?.users || [];
    const existing = users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
    if (existing) {
      if (existing.app_metadata?.qa_e2e !== true || String(existing.app_metadata?.qa_run_id) !== String(runId)) {
        throw new Error(`Refusing to reuse non-QA Auth identity ${email}`);
      }
      const { data: updated, error: updateError } = await db.auth.admin.updateUserById(existing.id, {
        password: pass,
        email_confirm: true,
        app_metadata: { ...existing.app_metadata, qa_e2e: true, qa_run_id: String(runId), role: 'student' },
        user_metadata: { ...existing.user_metadata, qa_e2e: true, qa_run_id: String(runId), full_name: fullName },
      });
      if (updateError) throw new Error(`adopt disposable learner: ${updateError.message}`);
      return updated.user;
    }
    if (users.length < perPage) break;
  }
  throw new Error(`create disposable learner: ${error?.message || 'no user returned'}`);
}

/**
 * Provision the disposable bookkeeping learner against QA, mirroring
 * provisionBookkeeping() in scripts/qa/provision-learner-program-holder-e2e.mjs
 * (which is production-only). Requires the seeded fixture rows from
 * scripts/qa/seed-bookkeeping-qa.mjs.
 */
async function provision(db, runId, statePath) {
  const marker = `qa-portal-e2e-${runId}`;
  const course = await must(
    db.from('courses').select('id,program_id').eq('id', BOOKKEEPING_COURSE_ID)
      .eq('is_active', true).eq('status', 'published').single(),
    'verify bookkeeping course (run scripts/qa/seed-bookkeeping-qa.mjs first)',
  );
  const program = await must(
    db.from('programs').select('id,tenant_id,slug').eq('id', course.program_id)
      .eq('slug', 'bookkeeping').single(),
    'verify bookkeeping program',
  );
  await must(
    db.from('program_courses').select('course_id').eq('program_id', program.id)
      .eq('course_id', course.id).single(),
    'verify canonical program-to-course mapping',
  );
  const workbook = await must(
    db.from('digital_workbooks').select('id').eq('program_id', program.id)
      .eq('slug', BOOKKEEPING_WORKBOOK_SLUG).eq('is_active', true).single(),
    'verify bookkeeping workbook',
  );
  const section = await must(
    db.from('digital_workbook_sections').select('id').eq('workbook_id', workbook.id)
      .eq('section_number', 2).single(),
    'verify second bookkeeping chapter',
  );
  const admin = await must(
    db.from('profiles').select('id').eq('tenant_id', program.tenant_id)
      .in('role', ['admin', 'super_admin']).like('email', '%@qa.invalid').order('id').limit(1).single(),
    'resolve dedicated QA approver in the bookkeeping tenant',
  );
  const state = {
    runId,
    marker,
    bookkeepingEnrollmentId: randomUUID(),
    bookkeepingProgramId: program.id,
    bookkeepingSectionId: section.id,
  };
  await writePrivateState(statePath, state);
  const email = `${marker}-learner@qa.invalid`;
  const pass = password();
  const name = '[QA E2E] Bookkeeping learner';
  const user = await createWalkLearner(db, { email, pass, runId, fullName: name });
  state.learner = { id: user.id, email, password: pass };
  await writePrivateState(statePath, state);
  process.stdout.write(`::add-mask::${pass}\n`);
  await must(
    db.from('profiles').upsert(
      { id: user.id, email, full_name: name, role: 'student', tenant_id: program.tenant_id },
      { onConflict: 'id' },
    ),
    'set disposable learner tenant',
  );
  await must(
    db.from('program_enrollments').insert({
      id: state.bookkeepingEnrollmentId,
      user_id: user.id,
      student_id: user.id,
      email,
      full_name: name,
      program_id: program.id,
      course_id: null,
      program_slug: program.slug,
      tenant_id: program.tenant_id,
      status: 'active',
      enrollment_state: 'active',
      // QA mode keeps 'paid' (the provisioner's production-disposable mode
      // uses 'waived'; the access gate admits both, and 'paid' is the value
      // the isolated-QA playback path has always used).
      payment_status: 'paid',
      source: 'qa-e2e',
      access_status: 'active',
      access_granted_at: new Date().toISOString(),
      approved_by: admin.id,
      approved_at: new Date().toISOString(),
      funding_source: 'qa-e2e',
      funding_verified: false,
      funding_status: 'unfunded_self_continuing',
      amount_paid_cents: 0,
      training_start_date: new Date().toISOString().slice(0, 10),
    }),
    'enroll disposable bookkeeping learner',
  );
  return state;
}

/**
 * Binding-checked teardown of exactly the fixture the runner created,
 * mirroring the bookkeeping path of the repo provisioner's cleanup mode.
 * Returns the verified remaining counts.
 */
async function cleanup(db, state) {
  const counts = {
    responsesDeleted: 0,
    responsesRemaining: -1,
    enrollmentDeleted: 0,
    enrollmentsRemaining: -1,
    derivedRemaining: -1,
    courseEnrollmentsRemaining: -1,
    profileDeleted: 0,
    authUserDeleted: 0,
  };
  const isMissingTableError = (error) => {
    const code = String(error?.code || '');
    const message = String(error?.message || '');
    return code === 'PGRST205' || /could not find the table|relation .* does not exist|42P01/i.test(message);
  };
  const checked = async (promise, label) => {
    const { data, error } = await promise;
    if (error) throw new Error(`QA cleanup ${label}: ${error.message}`);
    return data;
  };
  const deleteDerived = async (promise, label) => {
    const { error } = await promise;
    if (error && !isMissingTableError(error)) throw new Error(`QA cleanup ${label}: ${error.message}`);
  };
  const assertDerivedGone = async (promise, label) => {
    const { data, error } = await promise;
    if (error) {
      if (isMissingTableError(error)) return 0;
      throw new Error(`QA cleanup verify ${label}: ${error.message}`);
    }
    if ((data || []).length) throw new Error(`QA cleanup incomplete: ${label}`);
    return 0;
  };
  const deleteEnrollmentDerived = async (enrollmentId) => {
    await deleteDerived(
      db.from('notification_outbox').delete()
        .eq('template_key', 'enrollment_welcome').eq('entity_type', 'program_enrollment')
        .eq('entity_id', enrollmentId),
      'delete welcome outbox entry',
    );
    await deleteDerived(
      db.from('platform_events').delete()
        .eq('event_type', 'enrollment.confirmed').eq('subject_type', 'program_enrollment')
        .eq('subject_id', enrollmentId),
      'delete enrollment platform event',
    );
    await deleteDerived(
      db.from('rapids_action_queue').delete()
        .eq('entity_type', 'apprentice').eq('entity_id', enrollmentId)
        .eq('action_type', 'register_apprentice'),
      'delete RAPIDS queue entry',
    );
    await deleteDerived(
      db.from('staff_notifications').delete()
        .eq('type', 'apprentice_ready_for_rapids')
        .eq('metadata->>enrollment_id', enrollmentId),
      'delete RAPIDS staff notification',
    );
    await deleteDerived(
      db.from('notifications').delete().eq('metadata->>enrollment_id', enrollmentId),
      'delete holder enrollment notification',
    );
  };
  const countDerived = async (enrollmentId) => {
    let remaining = 0;
    const probes = [
      db.from('program_holder_students').select('id').eq('enrollment_id', enrollmentId).limit(1),
      db.from('notification_outbox').select('id')
        .eq('template_key', 'enrollment_welcome').eq('entity_type', 'program_enrollment')
        .eq('entity_id', enrollmentId).limit(1),
      db.from('platform_events').select('id')
        .eq('event_type', 'enrollment.confirmed').eq('subject_type', 'program_enrollment')
        .eq('subject_id', enrollmentId).limit(1),
      db.from('rapids_action_queue').select('id')
        .eq('entity_type', 'apprentice').eq('entity_id', enrollmentId)
        .eq('action_type', 'register_apprentice').limit(1),
      db.from('staff_notifications').select('id')
        .eq('type', 'apprentice_ready_for_rapids').eq('metadata->>enrollment_id', enrollmentId).limit(1),
      db.from('notifications').select('id').eq('metadata->>enrollment_id', enrollmentId).limit(1),
    ];
    for (const probe of probes) {
      const { data, error } = await probe;
      if (error) {
        if (isMissingTableError(error)) continue;
        throw new Error(`QA cleanup verify derived rows: ${error.message}`);
      }
      remaining += (data || []).length;
    }
    return remaining;
  };

  const learner = state.learner;
  const runId = state.runId;
  if (learner && state.bookkeepingSectionId) {
    // Delete only the exact fixture answers (the repo cleanup's rule: a
    // changed answer means something else wrote to this fixture — fail
    // loudly instead of deleting another writer's data).
    const answer = { notes: `Workbook persistence QA ${runId}`, practice1: '', practice2: '', practice3: '', nextGoal: '' };
    const scope = (query) => query.eq('user_id', learner.id).eq('section_id', state.bookkeepingSectionId);
    const first = await checked(
      scope(db.from('digital_workbook_responses').delete()).eq('version', 1)
        .eq('reviewed', false).eq('answers', JSON.stringify(answer)).select('section_id'),
      'delete exact bookkeeping fixture answer',
    );
    const second = await checked(
      scope(db.from('digital_workbook_responses').delete()).eq('version', 2)
        .eq('reviewed', false)
        .eq('answers', JSON.stringify({ ...answer, selfCheck: `Workbook self-check QA ${runId}` })).select('section_id'),
      'delete exact bookkeeping fixture self-check',
    );
    counts.responsesDeleted = (first?.length || 0) + (second?.length || 0);
    const remaining = await checked(
      scope(db.from('digital_workbook_responses').select('section_id')),
      'verify bookkeeping cleanup',
    );
    if (remaining.length) throw new Error('bookkeeping answer changed before cleanup');
    counts.responsesRemaining = 0;

    // The learner's own progress/course rows, as the repo cleanup clears.
    for (const table of [
      'video_playback_events', 'learner_video_checkpoint_responses', 'interactive_video_quiz_answers',
      'learner_video_notes', 'learner_video_progress', 'checkpoint_scores', 'lesson_progress',
    ]) {
      await deleteDerived(db.from(table).delete().eq('user_id', learner.id), `delete ${table}`);
    }
    await deleteDerived(db.from('resumes').delete().eq('user_id', learner.id), 'delete learner resumes');
    await checked(db.from('course_enrollments').delete().eq('student_id', learner.id), 'delete course enrollments');
  }

  if (state.bookkeepingEnrollmentId) {
    await deleteDerived(
      db.from('program_holder_students').delete().eq('enrollment_id', state.bookkeepingEnrollmentId),
      'delete bookkeeping holder link',
    );
    const enrollment = await checked(
      db.from('program_enrollments').select('id').eq('id', state.bookkeepingEnrollmentId).maybeSingle(),
      'read bookkeeping enrollment',
    );
    if (enrollment) {
      const rows = await checked(
        db.from('program_enrollments').delete().eq('id', state.bookkeepingEnrollmentId)
          .eq('user_id', state.learner.id).eq('student_id', state.learner.id).eq('email', state.learner.email)
          .is('course_id', null).eq('program_id', state.bookkeepingProgramId).eq('program_slug', 'bookkeeping')
          .eq('source', 'qa-e2e').select('id'),
        'delete bookkeeping enrollment',
      );
      if (rows?.length !== 1) throw new Error('QA cleanup bookkeeping enrollment changed before deletion');
      counts.enrollmentDeleted = 1;
    }
    await deleteEnrollmentDerived(state.bookkeepingEnrollmentId);
    counts.derivedRemaining = await countDerived(state.bookkeepingEnrollmentId);
    const enrollmentRows = await checked(
      db.from('program_enrollments').select('id').eq('id', state.bookkeepingEnrollmentId),
      'verify bookkeeping enrollment cleanup',
    );
    counts.enrollmentsRemaining = enrollmentRows.length;
  }

  if (learner) {
    const courseEnrollments = await checked(
      db.from('course_enrollments').select('id').eq('student_id', learner.id),
      'verify learner course enrollments',
    );
    counts.courseEnrollmentsRemaining = courseEnrollments.length;

    const { data: before } = await db.auth.admin.getUserById(learner.id);
    if (before?.user && !before.user.deleted_at) {
      const { error } = await db.auth.admin.deleteUser(learner.id, true);
      if (error && error.status !== 404 && error.code !== 'user_not_found') {
        throw new Error(`QA cleanup soft-delete learner Auth: ${error.message}`);
      }
    }
    const { data: after } = await db.auth.admin.getUserById(learner.id);
    counts.authUserDeleted = !after?.user || Boolean(after.user.deleted_at) ? 1 : 0;

    const profile = await checked(
      db.from('profiles').select('id,email,role').eq('id', learner.id).maybeSingle(),
      'read learner profile',
    );
    if (profile) {
      const rows = await checked(
        db.from('profiles').delete().eq('id', learner.id)
          .eq('role', profile.role).eq('email', profile.email).select('id'),
        'delete learner profile',
      );
      counts.profileDeleted = rows?.length || 0;
    } else {
      counts.profileDeleted = 1; // already gone (for example by cascade)
    }
  }
  return counts;
}

function generatedConfigSource() {
  return `// Generated by scripts/qa/run-bookkeeping-walk-qa.mjs for the duration of
// one walk run and deleted afterwards. Mirrors the device projects in
// playwright.config.ts and the timeouts in playwright.ci.config.ts; the
// target is the deployed QA LMS, so there is no webServer and no global
// setup (the deploy job and the runner's revision check warm the service).
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/bookkeeping-workbook-persistence-qa.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 240_000,
  reporter: 'line',
  use: {
    baseURL: process.env.QA_WALK_ORIGIN,
    ignoreHTTPSErrors: true,
    trace: 'off',
    screenshot: 'only-on-failure',
    navigationTimeout: 45_000,
    actionTimeout: 30_000,
  },
  projects: [
    {
      name: 'desktop-chrome',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'android-chrome',
      use: { ...devices['Pixel 7'], browserName: 'chromium' },
    },
  ],
});
`;
}

async function confirmServingRevision(walkOrigin, expectedSha) {
  const deadline = Date.now() + 5 * 60_000;
  let last = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${walkOrigin}/api/health`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 200 && body.service === 'lms' && body.ready === true && body.commit === expectedSha) {
        process.stdout.write(`[bookkeeping-walk-qa] Serving revision confirmed: ${expectedSha}.\n`);
        return;
      }
      last = `status ${response.status}, commit ${body.commit || 'unknown'}`;
    } catch (error) {
      last = error.name;
    }
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  throw new Error(`QA LMS did not confirm the expected revision within five minutes (${last}).`);
}

async function findEvidenceFile(dir) {
  const entries = await readdir(dir, { recursive: true }).catch(() => []);
  const match = entries.find((entry) => entry.endsWith('bookkeeping-persistence.json'));
  return match ? path.join(dir, match) : null;
}

async function main() {
  const { supabaseOrigin, walkOrigin } = await preflight();
  const db = createClient(supabaseOrigin, process.env.QA_SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await mkdir(OUTPUT_ROOT, { recursive: true });
  await confirmServingRevision(walkOrigin, process.env.EXPECTED_LMS_SHA);
  await writeFile(GENERATED_CONFIG, generatedConfigSource());

  const summary = { walkOrigin, expectedSha: process.env.EXPECTED_LMS_SHA, projects: [] };
  let allPassed = true;
  try {
    for (const project of PROJECTS) {
      const runId = `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}-${project.index}-sva-bookkeeping`;
      const statePath = path.resolve(`.qa-sva-bookkeeping-${project.name}.json`);
      const outputDir = path.resolve(OUTPUT_ROOT, project.name);
      await mkdir(outputDir, { recursive: true });
      const result = { project: project.name, runId, verdict: 'FAIL', specExitCode: null, cleanup: null, evidence: null };
      let state = null;
      try {
        state = await provision(db, runId, statePath);
        const run = spawnSync(
          'pnpm',
          [
            'exec', 'playwright', 'test',
            '--config', GENERATED_CONFIG,
            SPEC,
            `--project=${project.name}`,
            '--workers=1',
            '--retries=0',
            '--trace=off',
            '--reporter=line',
            `--output=${outputDir}`,
          ],
          {
            stdio: 'inherit',
            env: {
              ...process.env,
              QA_SVA_WALK: '1',
              QA_PORTAL_E2E_RUN_ID: runId,
              QA_BOOKKEEPING_PROJECT: project.name,
              QA_PORTAL_E2E_STATE_PATH: statePath,
              NEXT_PUBLIC_SUPABASE_URL: supabaseOrigin,
              SUPABASE_SERVICE_ROLE_KEY: process.env.QA_SUPABASE_SERVICE_ROLE_KEY,
              QA_WALK_ORIGIN: walkOrigin,
              EXPECTED_LMS_SHA: process.env.EXPECTED_LMS_SHA,
            },
          },
        );
        result.specExitCode = run.status;
        result.verdict = run.status === 0 ? 'PASS' : 'FAIL';
      } catch (error) {
        process.stderr.write(`[bookkeeping-walk-qa] ${project.name}: ${error.message}\n`);
        result.verdict = 'FAIL';
        result.error = error.message;
      } finally {
        // Cleanup runs even when provisioning stopped halfway: rebuild the
        // state from the file the provisioner checkpointed as it went.
        try {
          if (!state && (await readFile(statePath, 'utf8').catch(() => null))) {
            state = JSON.parse(await readFile(statePath, 'utf8'));
          }
          if (state) {
            result.cleanup = await cleanup(db, state);
            const clean =
              result.cleanup.responsesRemaining === 0 &&
              result.cleanup.enrollmentsRemaining === 0 &&
              result.cleanup.derivedRemaining === 0 &&
              result.cleanup.courseEnrollmentsRemaining === 0 &&
              result.cleanup.authUserDeleted === 1;
            if (!clean) result.verdict = 'FAIL';
            process.stdout.write(
              `[bookkeeping-walk-qa] CLEANUP ${project.name}: ${JSON.stringify(result.cleanup)}\n`,
            );
          }
        } catch (error) {
          process.stderr.write(`[bookkeeping-walk-qa] ${project.name} cleanup: ${error.message}\n`);
          result.verdict = 'FAIL';
          result.cleanupError = error.message;
        }
        await rm(statePath, { force: true });
      }
      const evidenceFile = await findEvidenceFile(outputDir);
      if (evidenceFile) {
        const target = path.join(OUTPUT_ROOT, `bookkeeping-persistence-${project.name}.json`);
        await copyFile(evidenceFile, target);
        result.evidence = target;
      }
      if (result.verdict !== 'PASS') allPassed = false;
      summary.projects.push(result);
      process.stdout.write(`WALK VERDICT (${project.name}): ${result.verdict}\n`);
    }
  } finally {
    await rm(GENERATED_CONFIG, { force: true });
  }
  await writeFile(path.join(OUTPUT_ROOT, 'walk-summary.json'), JSON.stringify(summary, null, 2));
  process.stdout.write(`[bookkeeping-walk-qa] Summary written to ${path.join(OUTPUT_ROOT, 'walk-summary.json')}.\n`);
  process.exit(allPassed ? 0 : 1);
}

await main();
