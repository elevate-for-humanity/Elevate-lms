#!/usr/bin/env node
/**
 * Idempotent fixture seeder for the Bookkeeping student-view walk, isolated
 * QA project ONLY.
 *
 * Why this exists (student-view audit, Elizabeth Greene, December 27-28,
 * 2026): the walk spec and the fixture contract behind it (mirrored from
 * scripts/qa/provision-learner-program-holder-e2e.mjs, mode
 * provision-bookkeeping) require these rows to ALREADY EXIST in the target
 * project before a disposable learner can be provisioned:
 *   - a programs row with slug 'bookkeeping' (the workbook definition's
 *     canonical program id is used when the row is first created);
 *   - a courses row with id BOOKKEEPING_COURSE_ID, is_active = true and
 *     status 'published', pointing at that program;
 *   - a program_courses mapping row for (program, course);
 *   - an active digital_workbooks row for the program with slug
 *     BOOKKEEPING_WORKBOOK_SLUG;
 *   - its 18 digital_workbook_sections, each linked to a published
 *     course_lessons row of the same course (section 2 is the chapter the
 *     walk saves into, and its lesson_id must be a real lesson UUID);
 *   - a dedicated QA approver: an Auth identity and admin profile whose
 *     email ends in @qa.invalid, in the program's tenant, to stand in the
 *     enrollment's approved_by field.
 * Production carries these rows from its own history; the isolated QA
 * project (elevate-lms-qa) does not, so this seeder creates exactly that
 * fixture shape — and nothing else. It never creates learners or
 * enrollments; the walk runner provisions those per run and removes them.
 *
 * Content source: the workbook definition itself,
 * scripts/curriculum/bookkeeping-workbook.mjs (bookkeepingWorkbook()),
 * which yields the 18 sections with their real titles, units and three
 * prompts each, plus the teaching chapters in
 * lib/lms/workbook-teaching/intuit-bookkeeping-guided-practice.json for
 * lesson body text. The QA seed therefore mirrors the production shape
 * instead of inventing placeholder content.
 *
 * Safety: the hard pre-flight is the student-view audit pattern from
 * scripts/qa/run-student-view-audit-ci.mjs, unchanged — CI only, both QA
 * variables present, the URL's project ref must be the approved isolated
 * QA project (elevate-lms-qa) and must not be production, and the QA key
 * must be accepted by that project's Auth health check. Any refusal exits
 * BEFORE anything is written. Local runs print NOT RUN and exit 3.
 * Re-running the seeder is safe: every row is read first and only created
 * or repaired when missing or drifted, and the seeder prints exactly what
 * it created, found, or repaired.
 *
 * Exit codes: 0 = seeded (or already seeded); 1 = seed step failed;
 * 2 = pre-flight refusal; 3 = NOT RUN (not in CI).
 */

import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { bookkeepingWorkbook } from '../curriculum/bookkeeping-workbook.mjs';
import {
  BOOKKEEPING_COURSE_ID,
  BOOKKEEPING_WORKBOOK_SLUG,
} from '../../lib/lms/bookkeeping-workbook-contract.ts';

const APPROVED_QA_PROJECT_REF = 'isdgjcdabhxxozarmxta'; // elevate-lms-qa
const PRODUCTION_PROJECT_REF = 'cuxzzpsyufcewtmicszk'; // elevate (production)
const REQUIRED_VARS = ['QA_SUPABASE_URL', 'QA_SUPABASE_SERVICE_ROLE_KEY'];

const QA_TENANT_SLUG = 'elevate-lms-qa';
const PROGRAM_SLUG = 'bookkeeping';
const COURSE_SLUG = 'intuit-bookkeeping-professional';
const COURSE_TITLE = 'Intuit Certified Bookkeeping Professional — Elevate Exam Preparation';
const APPROVER_EMAIL = 'sva-qa-approver@qa.invalid';
const APPROVER_NAME = '[QA E2E] Student-view audit approver';
// digital_workbooks.cover_image is NOT NULL. This is an existing repository
// asset for the bookkeeping program; the column only decorates the
// workbook landing card.
const WORKBOOK_COVER_IMAGE = '/images/pages/bookkeeping-ledger.webp';
const WORKBOOK_SOURCE_LIBRARY_ID =
  'lib/lms/workbook-teaching/intuit-bookkeeping-guided-practice.json';

function refuse(message) {
  process.stderr.write(`[seed-bookkeeping-qa] REFUSING TO RUN: ${message}\n`);
  process.stderr.write('[seed-bookkeeping-qa] Nothing was written.\n');
  process.exit(2);
}

function fail(message) {
  process.stderr.write(`[seed-bookkeeping-qa] SEED FAILED: ${message}\n`);
  process.exit(1);
}

/** Deterministic UUID (SHA-256 based, version/variant bits set) so every
 * re-run addresses the same fixture rows without a state file. */
function fixtureUuid(name) {
  const hash = createHash('sha256').update(`sva-qa:${name}`).digest('hex');
  const variant = ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80)
    .toString(16)
    .padStart(2, '0');
  return (
    `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-` +
    `${variant}${hash.slice(18, 20)}-${hash.slice(20, 32)}`
  );
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

async function preflight() {
  // (a) CI check — local runs are a clear NOT RUN, never a quiet skip.
  const inCI = process.env.CI === 'true' && process.env.GITHUB_ACTIONS === 'true';
  if (!inCI) {
    process.stdout.write(
      'BOOKKEEPING QA SEED: NOT RUN — this seeder runs only in CI against the isolated QA ' +
        'environment (protected GitHub environment: student-view-audit-qa). ' +
        'Local runs never use a production key and never write fixture rows.\n',
    );
    process.exit(3);
  }

  // (b) Both QA variables exist. Names only — values are never printed.
  const missing = REQUIRED_VARS.filter((name) => !process.env[name] || !process.env[name].trim());
  if (missing.length > 0) {
    refuse(`missing required QA variable(s): ${missing.join(', ')}`);
  }

  // (c) Project identity: the URL must name the approved QA project.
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
    refuse('QA_SUPABASE_URL points at the PRODUCTION project. This seeder never runs against production.');
  }
  if (ref !== APPROVED_QA_PROJECT_REF) {
    refuse(
      `QA_SUPABASE_URL project ref ${ref} is not the approved isolated QA project ` +
        `(${APPROVED_QA_PROJECT_REF}, elevate-lms-qa). Stop and report — do not substitute another project.`,
    );
  }

  // (d) The QA key must belong to the QA project: Auth health check.
  // The key travels only in the apikey header; it is never logged.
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
    '[seed-bookkeeping-qa] Pre-flight passed: CI confirmed, QA variables present, ' +
      'project is the approved isolated QA project (elevate-lms-qa), QA key accepted.\n',
  );
  return url.origin;
}

async function main() {
  const origin = await preflight();
  const db = createClient(origin, process.env.QA_SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const must = async (promise, label) => {
    const { data, error } = await promise;
    if (error) fail(`${label}: ${error.message}`);
    return data;
  };
  const report = { created: [], found: [], repaired: [] };

  // --- Tenant -------------------------------------------------------------
  // The isolated-QA schema contract requires a tenant with slug
  // 'elevate-lms-qa'; it is installed with the project identity. Look it
  // up and only create it if the identity stage has not run yet.
  let tenant = await must(
    db.from('tenants').select('id').eq('slug', QA_TENANT_SLUG).maybeSingle(),
    'look up QA tenant',
  );
  if (!tenant) {
    tenant = await must(
      db
        .from('tenants')
        .insert({ slug: QA_TENANT_SLUG, name: 'Elevate LMS QA (isolated)', status: 'active', active: true })
        .select('id')
        .single(),
      'create QA tenant',
    );
    report.created.push(`tenants:${QA_TENANT_SLUG}`);
  } else {
    report.found.push(`tenants:${QA_TENANT_SLUG}`);
  }

  // --- Program ------------------------------------------------------------
  // The workbook definition names the canonical production program id; use
  // it when creating the row so QA mirrors production. If a row with the
  // slug already exists under another id, adopt that id instead of
  // fighting the unique slug.
  const definition = bookkeepingWorkbook();
  let program = await must(
    db.from('programs').select('id,tenant_id').eq('slug', PROGRAM_SLUG).maybeSingle(),
    'look up bookkeeping program',
  );
  if (!program) {
    program = await must(
      db
        .from('programs')
        .insert({
          id: definition.program_id,
          slug: PROGRAM_SLUG,
          title: 'Bookkeeping',
          category: 'Business',
          description:
            'Independent exam preparation aligned to all four ICBP objective domains, with the guided-practice workbook the student-view walk exercises.',
          tenant_id: tenant.id,
          is_active: true,
        })
        .select('id,tenant_id')
        .single(),
      'create bookkeeping program',
    );
    report.created.push(`programs:${PROGRAM_SLUG}`);
  } else {
    report.found.push(`programs:${PROGRAM_SLUG}`);
    if (program.tenant_id !== tenant.id) {
      await must(
        db.from('programs').update({ tenant_id: tenant.id }).eq('id', program.id),
        'align bookkeeping program tenant',
      );
      program.tenant_id = tenant.id;
      report.repaired.push('programs:tenant_id');
    }
  }

  // --- Course -------------------------------------------------------------
  let course = await must(
    db.from('courses').select('id,program_id,status,is_active').eq('id', BOOKKEEPING_COURSE_ID).maybeSingle(),
    'look up bookkeeping course',
  );
  if (!course) {
    course = await must(
      db
        .from('courses')
        .insert({
          id: BOOKKEEPING_COURSE_ID,
          program_id: program.id,
          slug: COURSE_SLUG,
          title: COURSE_TITLE,
          status: 'published',
          is_active: true,
          published_at: new Date().toISOString(),
        })
        .select('id,program_id,status,is_active')
        .single(),
      'create bookkeeping course',
    );
    report.created.push(`courses:${BOOKKEEPING_COURSE_ID}`);
  } else {
    report.found.push(`courses:${BOOKKEEPING_COURSE_ID}`);
    const patch = {};
    if (course.program_id !== program.id) patch.program_id = program.id;
    if (course.status !== 'published') patch.status = 'published';
    if (course.is_active !== true) patch.is_active = true;
    if (Object.keys(patch).length > 0) {
      await must(db.from('courses').update(patch).eq('id', course.id), 'repair bookkeeping course');
      report.repaired.push(`courses:${Object.keys(patch).join(',')}`);
    }
  }

  // --- Canonical program-to-course mapping --------------------------------
  const mapping = await must(
    db
      .from('program_courses')
      .select('id')
      .eq('program_id', program.id)
      .eq('course_id', BOOKKEEPING_COURSE_ID)
      .maybeSingle(),
    'look up program_courses mapping',
  );
  if (!mapping) {
    await must(
      db.from('program_courses').insert({ program_id: program.id, course_id: BOOKKEEPING_COURSE_ID, is_required: true, order_index: 0 }),
      'create program_courses mapping',
    );
    report.created.push('program_courses:bookkeeping');
  } else {
    report.found.push('program_courses:bookkeeping');
  }

  // --- Course module (course_lessons.module_id is a required FK) ---------
  let module = await must(
    db.from('course_modules').select('id').eq('course_id', BOOKKEEPING_COURSE_ID).order('order_index').limit(1).maybeSingle(),
    'look up course module',
  );
  if (!module) {
    module = await must(
      db
        .from('course_modules')
        .insert({
          id: fixtureUuid('bookkeeping-module'),
          course_id: BOOKKEEPING_COURSE_ID,
          title: 'Bookkeeping guided-practice lessons',
          slug: 'sva-bookkeeping-lessons',
          order_index: 0,
          is_published: true,
        })
        .select('id')
        .single(),
      'create course module',
    );
    report.created.push('course_modules:sva-bookkeeping-lessons');
  } else {
    report.found.push('course_modules:existing');
  }

  // --- Lessons ------------------------------------------------------------
  // One published lesson per workbook section, in section order. Titles
  // and prompts come from the workbook definition itself; body text comes
  // from the matching teaching chapter.
  const teaching = JSON.parse(
    await readFile(new URL('../../lib/lms/workbook-teaching/intuit-bookkeeping-guided-practice.json', import.meta.url), 'utf8'),
  );
  const chapters = new Map((teaching.chapters || []).map((chapter) => [chapter.number, chapter]));
  const lessonIdBySection = new Map();
  for (const section of definition.sections) {
    const n = section.section_number;
    const lessonId = fixtureUuid(`bookkeeping-lesson:${n}`);
    lessonIdBySection.set(n, lessonId);
    const chapter = chapters.get(n);
    const html = chapter
      ? `<h2>${escapeHtml(chapter.heading)}</h2><p>${escapeHtml(chapter.text)}</p>` +
        `<h3>Worked example</h3><p>${escapeHtml(chapter.example)}</p>`
      : `<h2>${escapeHtml(section.title)}</h2>`;
    const row = {
      id: lessonId,
      course_id: BOOKKEEPING_COURSE_ID,
      module_id: module.id,
      slug: `sva-bookkeeping-lesson-${n}`,
      title: section.title,
      content: chapter ? `${chapter.text}\n\nWorked example: ${chapter.example}` : section.title,
      rendered_html: html,
      lesson_type: 'lesson',
      order_index: n,
      status: 'published',
      is_published: true,
      is_required: true,
      learning_objectives: section.objective_ids,
      content_json: {
        svaQaFixture: true,
        sourceVersion: teaching.version || null,
        competencyId: section.competency_id,
        objectiveIds: section.objective_ids,
      },
    };
    const existing = await must(
      db.from('course_lessons').select('id,is_published,status').eq('id', lessonId).maybeSingle(),
      `look up lesson ${n}`,
    );
    if (!existing) {
      await must(db.from('course_lessons').insert(row), `create lesson ${n}`);
      report.created.push(`course_lessons:${n}`);
    } else {
      report.found.push(`course_lessons:${n}`);
      if (existing.is_published !== true || existing.status !== 'published') {
        await must(
          db.from('course_lessons').update({ is_published: true, status: 'published' }).eq('id', lessonId),
          `publish lesson ${n}`,
        );
        report.repaired.push(`course_lessons:${n}:published`);
      }
    }
  }

  // --- Workbook -----------------------------------------------------------
  let workbook = await must(
    db.from('digital_workbooks').select('id,program_id,is_active').eq('slug', BOOKKEEPING_WORKBOOK_SLUG).maybeSingle(),
    'look up bookkeeping workbook',
  );
  if (!workbook) {
    workbook = await must(
      db
        .from('digital_workbooks')
        .insert({
          id: fixtureUuid(`workbook:${BOOKKEEPING_WORKBOOK_SLUG}`),
          slug: BOOKKEEPING_WORKBOOK_SLUG,
          title: definition.title,
          program_id: program.id,
          cover_image: WORKBOOK_COVER_IMAGE,
          source_library_id: WORKBOOK_SOURCE_LIBRARY_ID,
          is_active: true,
        })
        .select('id,program_id,is_active')
        .single(),
      'create bookkeeping workbook',
    );
    report.created.push(`digital_workbooks:${BOOKKEEPING_WORKBOOK_SLUG}`);
  } else {
    report.found.push(`digital_workbooks:${BOOKKEEPING_WORKBOOK_SLUG}`);
    const patch = {};
    if (workbook.program_id !== program.id) patch.program_id = program.id;
    if (workbook.is_active !== true) patch.is_active = true;
    if (Object.keys(patch).length > 0) {
      await must(db.from('digital_workbooks').update(patch).eq('id', workbook.id), 'repair bookkeeping workbook');
      report.repaired.push(`digital_workbooks:${Object.keys(patch).join(',')}`);
    }
  }

  // --- Workbook sections ----------------------------------------------------
  for (const section of definition.sections) {
    const n = section.section_number;
    const row = {
      id: fixtureUuid(`workbook-section:${n}`),
      workbook_id: workbook.id,
      section_number: n,
      title: section.title,
      unit: section.unit,
      // This workbook teaches in-app (lib/lms/workbook-teaching), not from
      // a stored PDF page map; 0 records "no PDF page", the same value the
      // HVAC guided-workbook seed uses for its in-app sections.
      pdf_page: 0,
      prompts: section.prompts,
      lesson_id: lessonIdBySection.get(n),
    };
    const existing = await must(
      db
        .from('digital_workbook_sections')
        .select('id,lesson_id')
        .eq('workbook_id', workbook.id)
        .eq('section_number', n)
        .maybeSingle(),
      `look up workbook section ${n}`,
    );
    if (!existing) {
      await must(db.from('digital_workbook_sections').insert(row), `create workbook section ${n}`);
      report.created.push(`digital_workbook_sections:${n}`);
    } else {
      report.found.push(`digital_workbook_sections:${n}`);
      if (existing.lesson_id !== row.lesson_id) {
        await must(
          db.from('digital_workbook_sections').update({ lesson_id: row.lesson_id }).eq('id', existing.id),
          `link workbook section ${n} to its lesson`,
        );
        report.repaired.push(`digital_workbook_sections:${n}:lesson_id`);
      }
      if (existing.id !== row.id) {
        // The walk addresses section 2 by whatever id the row carries; a
        // pre-existing row keeps its id. Nothing to repair.
      }
    }
  }

  // --- Dedicated QA approver ------------------------------------------------
  // The enrollment the walk creates must carry approved_by pointing at an
  // admin profile in the program's tenant whose email is @qa.invalid (the
  // fixture contract resolves exactly that). Ensure one standing fixture
  // identity exists; it never signs in through the UI.
  const findAuthUserByEmail = async (email) => {
    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage });
      if (error) fail(`list Auth users: ${error.message}`);
      const users = data?.users || [];
      const match = users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
      if (match) return match;
      if (users.length < perPage) return null;
    }
  };
  let approver = await findAuthUserByEmail(APPROVER_EMAIL);
  if (!approver) {
    const pass = `Qa!${randomBytes(18).toString('base64url')}9x`;
    process.stdout.write(`::add-mask::${pass}\n`);
    const { data, error } = await db.auth.admin.createUser({
      email: APPROVER_EMAIL,
      password: pass,
      email_confirm: true,
      app_metadata: { qa_e2e: true, qa_run_id: 'sva-standing-fixture', role: 'admin' },
      user_metadata: { qa_e2e: true, qa_run_id: 'sva-standing-fixture', full_name: APPROVER_NAME },
    });
    if (error) fail(`create QA approver: ${error.message}`);
    approver = data.user;
    report.created.push(`auth:${APPROVER_EMAIL}`);
  } else {
    report.found.push(`auth:${APPROVER_EMAIL}`);
  }
  await must(
    db.from('profiles').upsert(
      { id: approver.id, email: APPROVER_EMAIL, full_name: APPROVER_NAME, role: 'admin', tenant_id: tenant.id },
      { onConflict: 'id' },
    ),
    'upsert QA approver profile',
  );

  // --- Summary --------------------------------------------------------------
  const section2 = await must(
    db
      .from('digital_workbook_sections')
      .select('id,lesson_id')
      .eq('workbook_id', workbook.id)
      .eq('section_number', 2)
      .single(),
    'verify second bookkeeping chapter',
  );
  process.stdout.write(
    `[seed-bookkeeping-qa] Seed complete for the isolated QA project.\n` +
      `[seed-bookkeeping-qa] created (${report.created.length}): ${report.created.join(', ') || 'none'}\n` +
      `[seed-bookkeeping-qa] found (${report.found.length}): ${report.found.join(', ') || 'none'}\n` +
      `[seed-bookkeeping-qa] repaired (${report.repaired.length}): ${report.repaired.join(', ') || 'none'}\n` +
      `[seed-bookkeeping-qa] program=${program.id} course=${BOOKKEEPING_COURSE_ID} workbook=${workbook.id} ` +
      `section2=${section2.id} section2Lesson=${section2.lesson_id} approver=${approver.id}\n`,
  );
}

await main();
