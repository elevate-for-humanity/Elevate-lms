import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Regression coverage for the wrong-deny pattern sweep, DB-side fixes
// D1-D3 (Dec 29, 2026). The route gates were fixed in c0863092 and the
// video-progress gate in 20261229170000 (instance #1); these are the
// remaining database expressions that decided learner access from the
// legacy course_enrollments table alone, never consulting the
// canonical program_enrollments table:
//   D1 - flashcards_enrolled_read, practice_activities_enrolled_read,
//        course_module_settings_enrolled_read, and "Enrolled learners
//        can read lesson learning objects" (20261229190000, restated
//        from Rio's verbatim production readback by the correction
//        20261229194000)
//   D2 - public.can_edit_digital_workbook + workbook_assigned_read,
//        whose HVAC slug branch additionally required a legacy row on
//        the exact published course version (20261229191000)
//   D3 - holder_lesson_enrollment_required (RESTRICTIVE) on
//        course_lessons, whose enrollment branch was legacy-only
//        (20261229192000)
//   D4 - rpc_private.course_pacing_start, canonical-first but its
//        branch 1 matched the direct course_id only, so a learner
//        reaching a paced course only indirectly (program-only row)
//        got NULL (20261229195000, built from Rio's verbatim
//        pg_get_functiondef re-read of the true live body)
// Each fixture installs the pre-fix production expression (from the
// production-recorded migration files), proves the denial for a
// canonical-only learner, then applies the fix migration and proves
// the canonical branch admits exactly the learners the platform
// resolver admits - and nobody else. Production expressions were
// confirmed by Rio's Dec 29, 2026 pg_policies / pg_get_functiondef
// readbacks (run twice, agreed).
const migrationD1 = await readFile(
  new URL(
    '../../supabase/migrations/20261229190000_wrong_deny_enrolled_read_policies_program_enrollments.sql',
    import.meta.url,
  ),
  'utf8',
);
const migrationD1Correction = await readFile(
  new URL(
    '../../supabase/migrations/20261229194000_wrong_deny_enrolled_read_admin_check_correction.sql',
    import.meta.url,
  ),
  'utf8',
);
const migrationD2 = await readFile(
  new URL(
    '../../supabase/migrations/20261229191000_wrong_deny_hvac_workbook_program_enrollments.sql',
    import.meta.url,
  ),
  'utf8',
);
const migrationD3 = await readFile(
  new URL(
    '../../supabase/migrations/20261229192000_wrong_deny_holder_lesson_program_enrollments.sql',
    import.meta.url,
  ),
  'utf8',
);
const migrationD4 = await readFile(
  new URL(
    '../../supabase/migrations/20261229195000_wrong_deny_course_pacing_start_program_indirection.sql',
    import.meta.url,
  ),
  'utf8',
);

const course = '00000000-0000-4000-8000-000000000010';
const program = '00000000-0000-4000-8000-000000000011';
const otherProgram = '00000000-0000-4000-8000-000000000013';

const canonicalDirect = '00000000-0000-4000-8000-000000000101';
const canonicalProgramOnly = '00000000-0000-4000-8000-000000000102';
const legacyLearner = '00000000-0000-4000-8000-000000000103';
const noEnrollment = '00000000-0000-4000-8000-000000000104';
const revokedCanonical = '00000000-0000-4000-8000-000000000105';
const cancelledCanonical = '00000000-0000-4000-8000-000000000106';
const adminUser = '00000000-0000-4000-8000-000000000107';

async function asUser(db, user, run) {
  await db.exec('BEGIN');
  try {
    await db.exec('SET LOCAL ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return await run();
  } finally {
    await db.exec('ROLLBACK');
  }
}

// ---------------------------------------------------------------------
// D1 fixture: the four enrolled-read policies.
// ---------------------------------------------------------------------
async function fixtureD1() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('test.is_admin', true), ''), 'false')::boolean
    $$;
    -- Production's admin check in these four policies is
    -- rpc_private.is_admin() (Rio readback Q3); stubbed under that name.
    CREATE SCHEMA rpc_private;
    CREATE FUNCTION rpc_private.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('test.is_admin', true), ''), 'false')::boolean
    $$;

    CREATE TABLE public.courses(id uuid PRIMARY KEY, program_id uuid);
    CREATE TABLE public.program_courses(program_id uuid, course_id uuid);
    CREATE TABLE public.course_enrollments(student_id uuid, course_id uuid, status text, revoked_at timestamptz);
    CREATE TABLE public.program_enrollments(
      id uuid PRIMARY KEY, user_id uuid, student_id uuid,
      course_id uuid, program_id uuid, status text, revoked_at timestamptz
    );
    CREATE TABLE public.flashcards(id uuid PRIMARY KEY, course_id uuid);
    CREATE TABLE public.practice_activities(id uuid PRIMARY KEY, course_id uuid);
    CREATE TABLE public.course_module_settings(id uuid PRIMARY KEY, course_id uuid);
    CREATE TABLE public.lesson_learning_objects(id uuid PRIMARY KEY, lesson_id uuid, course_id uuid);

    -- The production policies BEFORE this fix: the VERBATIM expressions
    -- from Rio's Q3 readback (pg_policies deparse, Dec 29, 2026, run
    -- twice, agreed) - rpc_private.is_admin() and the wrapped
    -- ( SELECT auth.uid() AS uid ) form.
    ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
    CREATE POLICY flashcards_enrolled_read ON public.flashcards
    FOR SELECT TO authenticated
    USING (
      (rpc_private.is_admin() OR (EXISTS ( SELECT 1
         FROM course_enrollments ce
        WHERE ((ce.student_id = ( SELECT auth.uid() AS uid)) AND (ce.course_id = flashcards.course_id) AND (ce.status = 'active'::text)))))
    );
    ALTER TABLE public.practice_activities ENABLE ROW LEVEL SECURITY;
    CREATE POLICY practice_activities_enrolled_read ON public.practice_activities
    FOR SELECT TO authenticated
    USING (
      (rpc_private.is_admin() OR (EXISTS ( SELECT 1
         FROM course_enrollments ce
        WHERE ((ce.student_id = ( SELECT auth.uid() AS uid)) AND (ce.course_id = practice_activities.course_id) AND (ce.status = 'active'::text)))))
    );
    ALTER TABLE public.course_module_settings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY course_module_settings_enrolled_read ON public.course_module_settings
    FOR SELECT TO authenticated
    USING (
      (rpc_private.is_admin() OR (EXISTS ( SELECT 1
         FROM course_enrollments ce
        WHERE ((ce.student_id = ( SELECT auth.uid() AS uid)) AND (ce.course_id = course_module_settings.course_id) AND (ce.status = 'active'::text)))))
    );
    ALTER TABLE public.lesson_learning_objects ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Enrolled learners can read lesson learning objects"
    ON public.lesson_learning_objects FOR SELECT TO authenticated
    USING (
      (EXISTS ( SELECT 1
         FROM course_enrollments e
        WHERE ((e.course_id = lesson_learning_objects.course_id) AND (e.student_id = ( SELECT auth.uid() AS uid)))))
    );
    GRANT SELECT ON public.flashcards, public.practice_activities,
      public.course_module_settings, public.lesson_learning_objects TO authenticated;
    -- Policy expressions evaluate as the querying role: production's
    -- authenticated role holds SELECT on the enrollment tables and
    -- EXECUTE on the auth/admin helpers (Supabase defaults), so the
    -- fixture grants the same or every policy read fails on privilege
    -- before it can fail on the expression.
    GRANT USAGE ON SCHEMA public, auth, rpc_private TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, auth, rpc_private TO authenticated;

    -- The course's own program_id points at otherProgram, so the
    -- program-only learner below resolves ONLY through the
    -- program_courses link (the Rebecca Sebree shape).
    INSERT INTO public.courses VALUES ('${course}', '${otherProgram}');
    INSERT INTO public.program_courses VALUES ('${program}', '${course}');
    INSERT INTO public.program_enrollments VALUES
      (gen_random_uuid(), '${canonicalDirect}', '${canonicalDirect}', '${course}', '${program}', 'active', NULL),
      (gen_random_uuid(), '${canonicalProgramOnly}', '${canonicalProgramOnly}', NULL, '${program}', 'active', NULL),
      (gen_random_uuid(), '${revokedCanonical}', '${revokedCanonical}', '${course}', '${program}', 'active', now()),
      (gen_random_uuid(), '${cancelledCanonical}', '${cancelledCanonical}', '${course}', '${program}', 'cancelled', NULL);
    INSERT INTO public.course_enrollments VALUES ('${legacyLearner}', '${course}', 'active', NULL);
    INSERT INTO public.flashcards VALUES (gen_random_uuid(), '${course}');
    INSERT INTO public.practice_activities VALUES (gen_random_uuid(), '${course}');
    INSERT INTO public.course_module_settings VALUES (gen_random_uuid(), '${course}');
    INSERT INTO public.lesson_learning_objects VALUES (gen_random_uuid(), gen_random_uuid(), '${course}');
  `);
  return db;
}

const d1Tables = ['flashcards', 'practice_activities', 'course_module_settings', 'lesson_learning_objects'];

async function visibleRows(db, user, table, { admin = false } = {}) {
  return asUser(db, user, async () => {
    if (admin) await db.query("SELECT set_config('test.is_admin', 'true', true)");
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM public.${table}`);
    return rows[0].n;
  });
}

test('D1 before the fix, canonical-only learners are denied all four enrolled reads (the reported defect)', async () => {
  const db = await fixtureD1();
  try {
    for (const table of d1Tables) {
      assert.equal(await visibleRows(db, canonicalDirect, table), 0, `${table}: direct canonical`);
      assert.equal(await visibleRows(db, canonicalProgramOnly, table), 0, `${table}: program-only canonical`);
      assert.equal(await visibleRows(db, legacyLearner, table), 1, `${table}: legacy control`);
    }
  } finally {
    await db.close();
  }
});

test('D1 after the fix, canonical learners read; nobody else gains access', async () => {
  const db = await fixtureD1();
  try {
    // The shipped sequence: 20261229190000, then the Q3-verbatim
    // correction 20261229194000 (admin check spelled as production
    // stores it). The final stored expression must be the corrected one.
    await db.exec(migrationD1);
    await db.exec(migrationD1Correction);
    const { rows: qualRows } = await db.query(
      "SELECT qual FROM pg_policies WHERE policyname = 'flashcards_enrolled_read'",
    );
    assert.match(qualRows[0].qual, /rpc_private\.is_admin\(\)/);
    for (const table of d1Tables) {
      assert.equal(await visibleRows(db, canonicalDirect, table), 1, `${table}: direct canonical`);
      assert.equal(await visibleRows(db, canonicalProgramOnly, table), 1, `${table}: program-only canonical`);
      assert.equal(await visibleRows(db, legacyLearner, table), 1, `${table}: legacy preserved`);
      assert.equal(await visibleRows(db, noEnrollment, table), 0, `${table}: no enrollment still denied`);
      assert.equal(await visibleRows(db, revokedCanonical, table), 0, `${table}: revoked still denied`);
      assert.equal(await visibleRows(db, cancelledCanonical, table), 0, `${table}: cancelled still denied`);
      // The first three policies carry production's rpc_private.is_admin()
      // branch; lesson_learning_objects' production expression (Q3) has
      // NO admin branch, and the fix must not invent one - an admin with
      // no enrollment still sees nothing there.
      const adminExpected = table === 'lesson_learning_objects' ? 0 : 1;
      assert.equal(await visibleRows(db, adminUser, table, { admin: true }), adminExpected, `${table}: admin branch preserved`);
    }
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------
// D2 fixtures: the HVAC workbook pair.
// ---------------------------------------------------------------------
const hvacProgram = '00000000-0000-4000-8000-000000000211';
const epaCourse = '00000000-0000-4000-8000-000000000212';
const hvacV2Course = '00000000-0000-4000-8000-000000000213';
const guidedWorkbook = '00000000-0000-4000-8000-000000000214';
const techV2Workbook = '00000000-0000-4000-8000-000000000215';
const plainWorkbook = '00000000-0000-4000-8000-000000000216';
const hvacCanonical = '00000000-0000-4000-8000-000000000201';
const hvacCanonicalDirect = '00000000-0000-4000-8000-000000000202';
const hvacLegacy = '00000000-0000-4000-8000-000000000203';
const hvacPurchaser = '00000000-0000-4000-8000-000000000204';
const hvacNobody = '00000000-0000-4000-8000-000000000205';
const hvacRevoked = '00000000-0000-4000-8000-000000000206';

// The pre-fix production statements, verbatim from
// 20261228143500_hvac_workbook_course_version_continuity.sql (the
// trailing one-time reactivation UPDATE is a data repair, not part of
// the access definitions, and is omitted). Rio's production readback
// (pg_get_functiondef, Dec 29, 2026) confirms this body: its md5 is
// the reviewed-set pin 189d44282ae0ffdbf5976a4ce0bc090c.
const d2PrefixSql = `
alter policy workbook_assigned_read on public.digital_workbooks using (
  is_active and (
    rpc_private.workbook_purchase_access(id)
    or (select rpc_private.workbook_admin_read())
    or (
      rpc_private.workbook_program_access(program_id)
      and (
        slug not in ('hvac-epa608-guided-practice','hvac-technician-workbook-v2')
        or exists (
          select 1 from public.course_enrollments ce
          join public.courses c on c.id=ce.course_id
          where ce.student_id=(select auth.uid()) and ce.revoked_at is null
            and ce.status in ('active','completed')
            and c.program_id=digital_workbooks.program_id
            and c.is_active and c.status='published'
            and c.slug=case digital_workbooks.slug
              when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
              when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
        )
        or rpc_private.holder_program_workbook_read(program_id)
        or exists (
          select 1 from public.instructor_assignments a
          join public.courses c on c.id=a.course_id
          where a.instructor_id=(select auth.uid()) and a.active
            and c.program_id=digital_workbooks.program_id and c.is_active
            and c.status='published' and rpc_private.assigned_educator_course_read(c.id)
            and c.slug=case digital_workbooks.slug
              when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
              when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
        )
      )
    )
  )
);

create or replace function public.can_edit_digital_workbook(p_workbook_id uuid)
returns boolean language sql stable set search_path='' as $$
  select auth.uid() is not null and exists (
    select 1 from public.digital_workbooks w
    where w.id=p_workbook_id and w.is_active and (
      (
        exists (
          select 1 from public.program_enrollments e
          where coalesce(e.user_id,e.student_id)=(select auth.uid())
            and e.program_id=w.program_id and e.revoked_at is null
            and e.status in ('active','enrolled','in_progress','confirmed','completed')
        )
        and (
          w.slug not in ('hvac-epa608-guided-practice','hvac-technician-workbook-v2')
          or exists (
            select 1 from public.course_enrollments ce
            join public.courses c on c.id=ce.course_id
            where ce.student_id=(select auth.uid()) and ce.revoked_at is null
              and ce.status in ('active','completed')
              and c.program_id=w.program_id and c.is_active and c.status='published'
              and c.slug=case w.slug
                when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
                when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
          )
        )
      ) or rpc_private.workbook_purchase_access(w.id)
    )
  )
$$;
`;

async function fixtureD2Base() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE SCHEMA rpc_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;

    CREATE TABLE public.courses(id uuid PRIMARY KEY, slug text, program_id uuid, is_active boolean, status text);
    CREATE TABLE public.program_courses(program_id uuid, course_id uuid);
    CREATE TABLE public.course_enrollments(student_id uuid, course_id uuid, status text, revoked_at timestamptz);
    CREATE TABLE public.program_enrollments(
      id uuid PRIMARY KEY, user_id uuid, student_id uuid,
      course_id uuid, program_id uuid, status text, revoked_at timestamptz
    );
    CREATE TABLE public.digital_workbooks(id uuid PRIMARY KEY, slug text, program_id uuid, is_active boolean);
    CREATE TABLE public.instructor_assignments(id uuid PRIMARY KEY, instructor_id uuid, course_id uuid, active boolean);
    CREATE TABLE public.test_purchases(workbook_id uuid, user_id uuid);

    -- rpc_private stubs: workbook_program_access replicates the real
    -- function's canonical learner branch (20261214130000: program_
    -- enrollments by user_id OR student_id, revoked_at IS NULL,
    -- canonical statuses); the purchase stub reads the test table;
    -- the admin / holder / educator branches return false (they are
    -- separate OR branches, preserved verbatim by the fix).
    CREATE FUNCTION rpc_private.workbook_purchase_access(p_workbook_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (SELECT 1 FROM public.test_purchases tp WHERE tp.workbook_id = p_workbook_id AND tp.user_id = auth.uid())
    $$;
    CREATE FUNCTION rpc_private.workbook_admin_read() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION rpc_private.workbook_program_access(p_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.program_enrollments e
        WHERE (e.user_id = auth.uid() OR e.student_id = auth.uid())
          AND e.program_id = p_program AND e.revoked_at IS NULL
          AND e.status IN ('active','enrolled','in_progress','confirmed','completed')
      )
    $$;
    CREATE FUNCTION rpc_private.holder_program_workbook_read(p_program uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION rpc_private.assigned_educator_course_read(p_course uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

    INSERT INTO public.courses VALUES
      ('${epaCourse}', 'epa608-replacement-20261019', '${hvacProgram}', true, 'published'),
      ('${hvacV2Course}', 'hvac-v2-20261224', '${hvacProgram}', true, 'published');
    INSERT INTO public.digital_workbooks VALUES
      ('${guidedWorkbook}', 'hvac-epa608-guided-practice', '${hvacProgram}', true),
      ('${techV2Workbook}', 'hvac-technician-workbook-v2', '${hvacProgram}', true),
      ('${plainWorkbook}', 'some-other-workbook', '${hvacProgram}', true);
    INSERT INTO public.program_enrollments VALUES
      (gen_random_uuid(), '${hvacCanonical}', '${hvacCanonical}', NULL, '${hvacProgram}', 'active', NULL),
      (gen_random_uuid(), '${hvacCanonicalDirect}', '${hvacCanonicalDirect}', '${epaCourse}', '${hvacProgram}', 'active', NULL),
      (gen_random_uuid(), '${hvacLegacy}', '${hvacLegacy}', NULL, '${hvacProgram}', 'active', NULL),
      (gen_random_uuid(), '${hvacRevoked}', '${hvacRevoked}', NULL, '${hvacProgram}', 'active', now());
    INSERT INTO public.course_enrollments VALUES ('${hvacLegacy}', '${epaCourse}', 'active', NULL);
    INSERT INTO public.test_purchases VALUES ('${guidedWorkbook}', '${hvacPurchaser}');
  `);
  // CREATE the policy shell first (the Dec-28 statement is an ALTER).
  await db.exec(`
    ALTER TABLE public.digital_workbooks ENABLE ROW LEVEL SECURITY;
    CREATE POLICY workbook_assigned_read ON public.digital_workbooks FOR SELECT TO authenticated USING (false);
    GRANT SELECT ON public.digital_workbooks TO authenticated;
    -- Same privilege note as D1: the function and policy evaluate as
    -- the querying role in production, where authenticated holds these.
    GRANT USAGE ON SCHEMA public, auth, rpc_private TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, auth, rpc_private TO authenticated;
  `);
  await db.exec(d2PrefixSql);
  return db;
}

async function canEdit(db, user, workbook) {
  return asUser(db, user, async () => {
    const { rows } = await db.query('SELECT public.can_edit_digital_workbook($1::uuid) AS allowed', [workbook]);
    return rows[0].allowed;
  });
}

async function workbookVisible(db, user, workbook) {
  return asUser(db, user, async () => {
    const { rows } = await db.query('SELECT count(*)::int AS n FROM public.digital_workbooks WHERE id = $1', [workbook]);
    return rows[0].n;
  });
}

test('D2 before the fix, a canonical-only HVAC learner can neither read nor edit the two HVAC workbooks (the reported defect)', async () => {
  const db = await fixtureD2Base();
  try {
    assert.equal(await canEdit(db, hvacCanonical, guidedWorkbook), false);
    assert.equal(await canEdit(db, hvacCanonical, techV2Workbook), false);
    assert.equal(await workbookVisible(db, hvacCanonical, guidedWorkbook), 0);
    assert.equal(await workbookVisible(db, hvacCanonical, techV2Workbook), 0);
    // Controls: the legacy learner and the purchaser pass pre-fix, and
    // the non-HVAC workbook was never slug-gated.
    assert.equal(await canEdit(db, hvacLegacy, guidedWorkbook), true);
    assert.equal(await canEdit(db, hvacPurchaser, guidedWorkbook), true);
    assert.equal(await canEdit(db, hvacCanonical, plainWorkbook), true);
  } finally {
    await db.close();
  }
});

test('D2 after the fix, canonical HVAC learners read and edit; nobody else gains access', async () => {
  const db = await fixtureD2Base();
  try {
    await db.exec(migrationD2);
    assert.equal(await canEdit(db, hvacCanonical, guidedWorkbook), true, 'program-only canonical, guided practice');
    assert.equal(await canEdit(db, hvacCanonical, techV2Workbook), true, 'program-only canonical, technician v2');
    assert.equal(await canEdit(db, hvacCanonicalDirect, guidedWorkbook), true, 'direct-course canonical');
    assert.equal(await workbookVisible(db, hvacCanonical, guidedWorkbook), 1);
    assert.equal(await workbookVisible(db, hvacCanonical, techV2Workbook), 1);
    assert.equal(await canEdit(db, hvacLegacy, guidedWorkbook), true, 'legacy preserved');
    assert.equal(await workbookVisible(db, hvacLegacy, guidedWorkbook), 1, 'legacy preserved');
    assert.equal(await canEdit(db, hvacPurchaser, guidedWorkbook), true, 'purchase path untouched');
    assert.equal(await workbookVisible(db, hvacPurchaser, guidedWorkbook), 1, 'purchase path untouched');
    assert.equal(await canEdit(db, hvacCanonical, plainWorkbook), true, 'non-HVAC slug unchanged');
    assert.equal(await canEdit(db, hvacNobody, guidedWorkbook), false, 'no enrollment still denied');
    assert.equal(await workbookVisible(db, hvacNobody, guidedWorkbook), 0, 'no enrollment still denied');
    assert.equal(await canEdit(db, hvacRevoked, guidedWorkbook), false, 'revoked still denied');
    assert.equal(await workbookVisible(db, hvacRevoked, guidedWorkbook), 0, 'revoked still denied');
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------
// D3 fixture: the restrictive holder policy on course_lessons.
// ---------------------------------------------------------------------
const holderCanonical = '00000000-0000-4000-8000-000000000301';
const holderNone = '00000000-0000-4000-8000-000000000302';
const holderLegacy = '00000000-0000-4000-8000-000000000303';
const holderRevoked = '00000000-0000-4000-8000-000000000304';
const plainLearner = '00000000-0000-4000-8000-000000000305';
const lessonRow = '00000000-0000-4000-8000-000000000320';

async function fixtureD3() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE SCHEMA rpc_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE FUNCTION rpc_private.assigned_educator_lesson_read(p_lesson uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE FUNCTION rpc_private.holder_program_lesson_read(p_lesson uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

    CREATE TABLE public.profiles(id uuid PRIMARY KEY, role text);
    CREATE TABLE public.courses(id uuid PRIMARY KEY, program_id uuid);
    CREATE TABLE public.program_courses(program_id uuid, course_id uuid);
    CREATE TABLE public.course_enrollments(student_id uuid, course_id uuid, status text, revoked_at timestamptz);
    CREATE TABLE public.program_enrollments(
      id uuid PRIMARY KEY, user_id uuid, student_id uuid,
      course_id uuid, program_id uuid, status text, revoked_at timestamptz
    );
    CREATE TABLE public.course_lessons(id uuid PRIMARY KEY, course_id uuid);

    ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;
    CREATE POLICY lessons_permissive_read ON public.course_lessons
      FOR SELECT TO authenticated USING (true);
    -- The production restrictive policy BEFORE this fix, verbatim from
    -- the recorded production definition
    -- (20261228160500_record_course_lessons_production_definition.sql).
    CREATE POLICY holder_lesson_enrollment_required ON public.course_lessons
      AS RESTRICTIVE
      FOR SELECT TO authenticated
      USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR (NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'::text))))) OR (EXISTS ( SELECT 1 FROM course_enrollments e WHERE ((e.student_id = ( SELECT auth.uid() AS uid)) AND (e.course_id = course_lessons.course_id) AND (e.status = ANY (ARRAY['active'::text, 'enrolled'::text, 'in_progress'::text, 'completed'::text])))))));
    GRANT SELECT ON public.course_lessons TO authenticated;
    -- Same privilege note as D1: the restrictive policy's branches
    -- read profiles and the enrollment tables as the querying role.
    GRANT USAGE ON SCHEMA public, auth, rpc_private TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, auth, rpc_private TO authenticated;

    INSERT INTO public.profiles VALUES
      ('${holderCanonical}', 'program_holder'),
      ('${holderNone}', 'program_holder'),
      ('${holderLegacy}', 'program_holder'),
      ('${holderRevoked}', 'program_holder'),
      ('${plainLearner}', 'student');
    INSERT INTO public.courses VALUES ('${course}', '${otherProgram}');
    INSERT INTO public.program_courses VALUES ('${program}', '${course}');
    INSERT INTO public.program_enrollments VALUES
      (gen_random_uuid(), '${holderCanonical}', '${holderCanonical}', NULL, '${program}', 'active', NULL),
      (gen_random_uuid(), '${holderRevoked}', '${holderRevoked}', NULL, '${program}', 'active', now());
    INSERT INTO public.course_enrollments VALUES ('${holderLegacy}', '${course}', 'active', NULL);
    INSERT INTO public.course_lessons VALUES ('${lessonRow}', '${course}');
  `);
  return db;
}

async function lessonVisible(db, user) {
  return asUser(db, user, async () => {
    const { rows } = await db.query('SELECT count(*)::int AS n FROM public.course_lessons');
    return rows[0].n;
  });
}

test('D3 before the fix, a program_holder whose only enrollment is canonical is denied the lesson read (the reported defect)', async () => {
  const db = await fixtureD3();
  try {
    assert.equal(await lessonVisible(db, holderCanonical), 0);
    assert.equal(await lessonVisible(db, holderLegacy), 1, 'legacy control');
    assert.equal(await lessonVisible(db, plainLearner), 1, 'non-holder passes the NOT-holder branch');
  } finally {
    await db.close();
  }
});

test('D3 after the fix, the canonical program_holder reads; holders without a qualifying enrollment stay denied and non-holders are unchanged', async () => {
  const db = await fixtureD3();
  try {
    await db.exec(migrationD3);
    assert.equal(await lessonVisible(db, holderCanonical), 1);
    assert.equal(await lessonVisible(db, holderLegacy), 1, 'legacy preserved');
    assert.equal(await lessonVisible(db, holderNone), 0, 'holder with no enrollment still denied');
    assert.equal(await lessonVisible(db, holderRevoked), 0, 'revoked still denied');
    assert.equal(await lessonVisible(db, plainLearner), 1, 'non-holder behavior unchanged');
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------
// D4 fixture: rpc_private.course_pacing_start. The pre-fix function
// installed here is the TRUE live body from Rio's verbatim
// pg_get_functiondef re-read of production (Dec 29, 2026, run twice,
// agreed) - NOT the stale Q2 readback text, which keyed branch 1 on
// the course's program_id and is used nowhere in this suite.
// ---------------------------------------------------------------------
const d4ProgramA = '00000000-0000-4000-8000-0000000000a1'; // learner's program
const d4ProgramB = '00000000-0000-4000-8000-0000000000b1'; // a different program
const d4CourseLinked = '00000000-0000-4000-8000-0000000000c1'; // program_id = B, linked to A via program_courses (Rebecca shape)
const d4CourseOwned = '00000000-0000-4000-8000-0000000000c2'; // program_id = A, no program_courses row
const d4CourseDirect = '00000000-0000-4000-8000-0000000000c3'; // named directly by enrollments

const d4RebeccaPre = '00000000-0000-4000-8000-000000000101';
const d4IndirectOwned = '00000000-0000-4000-8000-000000000102';
const d4Direct = '00000000-0000-4000-8000-000000000103';
const d4PostReshape = '00000000-0000-4000-8000-000000000104';
const d4LegacyOnly = '00000000-0000-4000-8000-000000000105';
const d4LegacyPlusCanon = '00000000-0000-4000-8000-000000000106';
const d4RevokedIndirect = '00000000-0000-4000-8000-000000000107';
const d4CancelledIndirect = '00000000-0000-4000-8000-000000000108';
const d4Nobody = '00000000-0000-4000-8000-000000000109';
const d4RevokedDirectValidIndirect = '00000000-0000-4000-8000-000000000110';
const d4IndirectChain = '00000000-0000-4000-8000-000000000111';

const d4GapCases = [
  // [user, course, start the fix must return]
  [d4RebeccaPre, d4CourseLinked, '2026-11-11T10:00:00.000Z'],
  [d4IndirectOwned, d4CourseOwned, '2026-10-02T09:00:00.000Z'],
  [d4IndirectChain, d4CourseLinked, '2026-09-15T12:00:00.000Z'],
  [d4RevokedDirectValidIndirect, d4CourseLinked, '2026-11-19T09:00:00.000Z'],
];
const d4ServedCases = [
  [d4Direct, d4CourseDirect], // direct, training_start_date chain head
  [d4PostReshape, d4CourseLinked], // Rebecca post-reshape: direct row names the course
  [d4LegacyOnly, d4CourseDirect], // branch 2 legacy fallback
  [d4LegacyPlusCanon, d4CourseDirect], // canonical wins; branch 2 guard blocks legacy
];
const d4DeniedCases = [
  [d4RevokedIndirect, d4CourseLinked],
  [d4CancelledIndirect, d4CourseLinked],
  [d4Nobody, d4CourseLinked],
  [d4Nobody, d4CourseDirect],
];

async function fixtureD4() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA rpc_private;
    CREATE TABLE public.courses(id uuid PRIMARY KEY, program_id uuid);
    CREATE TABLE public.program_courses(program_id uuid, course_id uuid);
    CREATE TABLE public.program_enrollments(
      id uuid PRIMARY KEY, user_id uuid, student_id uuid,
      course_id uuid, program_id uuid, status text, revoked_at timestamptz,
      training_start_date date, student_start_date timestamptz,
      start_date timestamptz, started_at timestamptz,
      access_granted_at timestamptz, enrolled_at timestamptz,
      created_at timestamptz, updated_at timestamptz
    );
    CREATE TABLE public.course_enrollments(
      student_id uuid, course_id uuid, status text, revoked_at timestamptz,
      created_at timestamptz
    );
    -- The production function BEFORE this fix: the TRUE live body
    -- (Rio's verbatim pg_get_functiondef re-read, Dec 29, 2026).
    CREATE OR REPLACE FUNCTION rpc_private.course_pacing_start(
      p_user uuid,
      p_course uuid
    ) RETURNS timestamp with time zone
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $$
      SELECT coalesce(
        (SELECT CASE WHEN e.status IN ('active','enrolled','in_progress','confirmed','completed') AND e.revoked_at IS NULL
                 THEN coalesce(e.training_start_date::timestamp AT TIME ZONE 'America/Indiana/Indianapolis', e.student_start_date, e.start_date, e.started_at, e.access_granted_at, e.enrolled_at, e.created_at) END
           FROM public.program_enrollments e
          WHERE (e.user_id = p_user OR e.student_id = p_user) AND e.course_id = p_course
          ORDER BY e.updated_at DESC LIMIT 1),
        (SELECT e.created_at FROM public.course_enrollments e
          WHERE e.student_id = p_user AND e.course_id = p_course
            AND e.status IN ('active','enrolled','in_progress','confirmed','completed') AND e.revoked_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.program_enrollments pe
                             WHERE pe.course_id = p_course AND (pe.user_id = p_user OR pe.student_id = p_user))
          ORDER BY e.created_at DESC LIMIT 1))
    $$;
    -- Production-equivalent privileges for the querying role: the
    -- platform calls rpc_private helpers as authenticated, and the
    -- SECURITY DEFINER body reads the tables as its owner. (The
    -- D1-D3 fixture failure at 8859a613 was a missing-grants 42501;
    -- these grants are the fix, applied here from the start.)
    GRANT USAGE ON SCHEMA public, rpc_private TO authenticated;
    GRANT EXECUTE ON FUNCTION rpc_private.course_pacing_start(uuid, uuid) TO authenticated;

    INSERT INTO public.courses VALUES
      ('${d4CourseLinked}', '${d4ProgramB}'),
      ('${d4CourseOwned}', '${d4ProgramA}'),
      ('${d4CourseDirect}', '${d4ProgramB}');
    INSERT INTO public.program_courses VALUES ('${d4ProgramA}', '${d4CourseLinked}');

    -- Program-only canonical enrollments (course_id NULL, program A).
    INSERT INTO public.program_enrollments
      (id, user_id, student_id, course_id, program_id, status, revoked_at, created_at, updated_at) VALUES
      (gen_random_uuid(), '${d4RebeccaPre}', '${d4RebeccaPre}', NULL, '${d4ProgramA}', 'active', NULL, '2026-11-11T10:00:00Z', '2026-11-11T10:00:00Z'),
      (gen_random_uuid(), '${d4IndirectOwned}', '${d4IndirectOwned}', NULL, '${d4ProgramA}', 'active', NULL, '2026-10-02T09:00:00Z', '2026-10-02T09:00:00Z'),
      (gen_random_uuid(), '${d4RevokedIndirect}', '${d4RevokedIndirect}', NULL, '${d4ProgramA}', 'active', '2026-12-01T00:00:00Z', '2026-11-01T09:00:00Z', '2026-12-01T00:00:00Z'),
      (gen_random_uuid(), '${d4CancelledIndirect}', '${d4CancelledIndirect}', NULL, '${d4ProgramA}', 'cancelled', NULL, '2026-11-01T09:00:00Z', '2026-11-01T09:00:00Z');
    -- Indirect with a mid-chain start date (student_start_date wins over created_at).
    INSERT INTO public.program_enrollments
      (id, user_id, student_id, course_id, program_id, status, revoked_at, student_start_date, created_at, updated_at) VALUES
      (gen_random_uuid(), '${d4IndirectChain}', '${d4IndirectChain}', NULL, '${d4ProgramA}', 'active', NULL, '2026-09-15T12:00:00Z', '2026-09-01T09:00:00Z', '2026-09-15T12:00:00Z');
    -- Direct canonical enrollments.
    INSERT INTO public.program_enrollments
      (id, user_id, student_id, course_id, program_id, status, revoked_at, training_start_date, created_at, updated_at) VALUES
      (gen_random_uuid(), '${d4Direct}', '${d4Direct}', '${d4CourseDirect}', '${d4ProgramB}', 'active', NULL, DATE '2026-09-29', '2026-09-20T09:00:00Z', '2026-09-20T09:00:00Z'),
      (gen_random_uuid(), '${d4PostReshape}', '${d4PostReshape}', '${d4CourseLinked}', '${d4ProgramA}', 'active', NULL, NULL, '2026-11-24T15:35:00Z', '2026-11-24T15:35:00Z'),
      (gen_random_uuid(), '${d4LegacyPlusCanon}', '${d4LegacyPlusCanon}', '${d4CourseDirect}', '${d4ProgramB}', 'active', NULL, NULL, '2026-08-10T09:00:00Z', '2026-08-10T09:00:00Z');
    -- Revoked direct + valid indirect (the branch-1b fallback case).
    INSERT INTO public.program_enrollments
      (id, user_id, student_id, course_id, program_id, status, revoked_at, created_at, updated_at) VALUES
      (gen_random_uuid(), '${d4RevokedDirectValidIndirect}', '${d4RevokedDirectValidIndirect}', '${d4CourseLinked}', '${d4ProgramA}', 'active', '2026-12-05T00:00:00Z', '2026-11-20T09:00:00Z', '2026-12-05T00:00:00Z'),
      (gen_random_uuid(), '${d4RevokedDirectValidIndirect}', '${d4RevokedDirectValidIndirect}', NULL, '${d4ProgramA}', 'active', NULL, '2026-11-19T09:00:00Z', '2026-11-19T09:00:00Z');
    -- Legacy rows.
    INSERT INTO public.course_enrollments VALUES
      ('${d4LegacyOnly}', '${d4CourseDirect}', 'active', NULL, '2026-07-01T09:00:00Z'),
      ('${d4LegacyPlusCanon}', '${d4CourseDirect}', 'active', NULL, '2026-07-02T09:00:00Z');
  `);
  return db;
}

const d4Iso = value => (value == null ? null : new Date(value).toISOString());

async function pacingStart(db, user, courseId) {
  return asUser(db, user, async () => {
    const { rows } = await db.query(
      'SELECT rpc_private.course_pacing_start($1::uuid, $2::uuid) AS start',
      [user, courseId],
    );
    return rows[0].start;
  });
}

test('D4 before the fix, learners reaching a paced course only indirectly get no pacing start (the reported defect)', async () => {
  const db = await fixtureD4();
  try {
    for (const [user, courseId] of d4GapCases) {
      assert.equal(await pacingStart(db, user, courseId), null, `${user} must be unserved pre-fix`);
    }
    // Controls: everyone the true body already serves is served.
    for (const [user, courseId] of d4ServedCases) {
      assert.notEqual(await pacingStart(db, user, courseId), null, `${user} control must be served pre-fix`);
    }
    assert.equal(d4Iso(await pacingStart(db, d4PostReshape, d4CourseLinked)), '2026-11-24T15:35:00.000Z');
    assert.equal(d4Iso(await pacingStart(db, d4LegacyOnly, d4CourseDirect)), '2026-07-01T09:00:00.000Z');
    assert.equal(d4Iso(await pacingStart(db, d4LegacyPlusCanon, d4CourseDirect)), '2026-08-10T09:00:00.000Z');
    for (const [user, courseId] of d4DeniedCases) {
      assert.equal(await pacingStart(db, user, courseId), null, `${user} must stay denied pre-fix`);
    }
  } finally {
    await db.close();
  }
});

test('D4 after the fix, the indirect population gains exactly the canonical start and every served value is identical', async () => {
  const db = await fixtureD4();
  try {
    const before = new Map();
    for (const [user, courseId] of [...d4GapCases, ...d4ServedCases, ...d4DeniedCases]) {
      before.set(`${user}|${courseId}`, d4Iso(await pacingStart(db, user, courseId)));
    }
    await db.exec(migrationD4);
    for (const [user, courseId, expected] of d4GapCases) {
      assert.equal(before.get(`${user}|${courseId}`), null, `${user} gap case must start unserved`);
      assert.equal(d4Iso(await pacingStart(db, user, courseId)), expected, `${user} gains the canonical start`);
    }
    for (const [user, courseId] of d4ServedCases) {
      assert.equal(
        d4Iso(await pacingStart(db, user, courseId)),
        before.get(`${user}|${courseId}`),
        `${user} already served: value must be identical`,
      );
    }
    for (const [user, courseId] of d4DeniedCases) {
      assert.equal(await pacingStart(db, user, courseId), null, `${user} stays denied after the fix`);
    }
  } finally {
    await db.close();
  }
});
