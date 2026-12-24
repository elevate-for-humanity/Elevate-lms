// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { learnerPaperworkQuery } from '../../scripts/supabase/reviewed-stabilization-migrations.mjs';

const original = readFileSync(
  'supabase/migrations/20261025134303_repair_onboarding_document_table_reference.sql',
  'utf8',
);
const repair = readFileSync(
  'supabase/migrations/20261202183139_conditional_beauty_transfer_document_gate.sql',
  'utf8',
);
const paperworkRepair = readFileSync(
  'supabase/migrations/20261203120947_retire_unrelated_beauty_enrollment_paperwork.sql',
  'utf8',
);
const originalTrigger = readFileSync(
  'supabase/migrations/20260220200001_onboarding_approval_policy.sql',
  'utf8',
).split('CREATE OR REPLACE FUNCTION trg_check_enrollment_approval()')[1];
const learnerId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';
const beautyPrograms = [
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'esthetician-apprenticeship',
  'nail-technician-apprenticeship',
];

type Requirement = { requirement: string; status: string; verified: boolean };
let db: PGlite;

async function verify() {
  return (
    await db.query<Requirement>('SELECT * FROM public.verify_enrollment_complete_internal($1)', [
      learnerId,
    ])
  ).rows;
}

function transferRequirement(rows: Requirement[]) {
  return rows.find((row) => row.requirement === 'Transfer hours documentation');
}

function completion(rows: Requirement[]) {
  return rows.find((row) => row.requirement === 'ALL REQUIREMENTS MET');
}

async function addTransferEvidence(
  documentType: string,
  status: string,
  verificationStatus: string | null = null,
  userId = learnerId,
) {
  await db.query(
    'INSERT INTO public.documents(user_id,document_type,status,verification_status) VALUES ($1,$2,$3,$4)',
    [userId, documentType, status, verificationStatus],
  );
}

beforeAll(async () => {
  // Real PostgreSQL execution in a disposable in-memory database. This suite
  // has no credentials, connections, or writes to production or shared QA.
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.profiles (
      id uuid PRIMARY KEY, full_name text, phone text, email text, orientation_completed boolean
    );
    CREATE TABLE public.license_agreement_acceptances (user_id uuid, agreement_type text);
    CREATE TABLE public.handbook_acknowledgments (user_id uuid, full_acknowledgment boolean);
    CREATE TABLE public.documents (
      user_id uuid, document_type text, status text, verification_status text
    );
    CREATE TABLE public.applications (user_id uuid, status text, updated_at timestamptz);
    CREATE TABLE public.program_enrollments (
      user_id uuid, student_id uuid, program_slug text, transfer_hours numeric,
      enrollment_state text, status text, next_required_action text
    );
    CREATE TABLE public.onboarding_progress (
      user_id uuid, is_complete boolean, status text, completed_at timestamptz,
      profile_completed boolean DEFAULT false, agreements_completed boolean DEFAULT false,
      handbook_acknowledged boolean DEFAULT false, documents_uploaded boolean DEFAULT false
    );
    CREATE SCHEMA private;
    CREATE SCHEMA rpc_private;
    CREATE FUNCTION private.assert_self_or_staff(p_user_id uuid) RETURNS void
      LANGUAGE plpgsql AS $$
      BEGIN
        IF current_setting('test.actor_id',true)::uuid IS DISTINCT FROM p_user_id THEN
          RAISE EXCEPTION 'Test actor is not the learner' USING ERRCODE='42501';
        END IF;
      END;
      $$;
  `);
  await db.exec(original);
  // Preserve the deployed wrapper shape; only its external actor assertion is
  // supplied by the isolated fixture. The production wrappers are not edited.
  await db.exec(`
    CREATE FUNCTION rpc_private.verify_enrollment_complete(p_user_id uuid)
      RETURNS TABLE(requirement text,status text,verified boolean)
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      BEGIN
        PERFORM private.assert_self_or_staff(p_user_id);
        RETURN QUERY SELECT * FROM public.verify_enrollment_complete_internal(p_user_id);
      END;
      $$;
    CREATE FUNCTION public.verify_enrollment_complete(p_user_id uuid)
      RETURNS TABLE(requirement text,status text,verified boolean)
      LANGUAGE sql SET search_path=pg_catalog,public,rpc_private AS $$
        SELECT * FROM rpc_private.verify_enrollment_complete($1)
      $$;
  `);
  await db.exec(`CREATE OR REPLACE FUNCTION trg_check_enrollment_approval()${originalTrigger}`);
  await db.exec(`
    REVOKE ALL ON FUNCTION public.verify_enrollment_complete_internal(uuid) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.verify_enrollment_complete_internal(uuid) TO service_role;
    REVOKE ALL ON FUNCTION public.trg_check_enrollment_approval() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.trg_check_enrollment_approval() TO service_role;
    ALTER FUNCTION public.trg_check_enrollment_approval() SET search_path=pg_catalog,public;
  `);
  await db.exec(repair);
  await db.exec(`
    CREATE TABLE public.programs (id uuid PRIMARY KEY, slug text);
    ALTER TABLE public.program_enrollments ADD COLUMN id uuid, ADD COLUMN program_id uuid;
    CREATE TABLE public.apprentice_document_types (program_slug text, document_type text, is_required boolean);
    CREATE TABLE public.enrollment_requirements (
      enrollment_id uuid, requirement_type text, status text, evidence_url text, updated_at timestamptz
    );
  `);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec('BEGIN');
  await db.query("SELECT set_config('test.actor_id',$1,true)", [learnerId]);
  for (const statement of [
    "INSERT INTO public.profiles VALUES ($1,'Synthetic learner','test-phone','learner@example.test',true)",
    "INSERT INTO public.applications VALUES ($1,'pending',NULL)",
    "INSERT INTO public.program_enrollments VALUES ($1,NULL,'barber-apprenticeship',0,'onboarding','pending','ONBOARDING')",
    "INSERT INTO public.onboarding_progress(user_id,is_complete,status,completed_at) VALUES ($1,false,'pending',NULL)",
  ]) {
    await db.query(statement, [learnerId]);
  }
  await db.query(
    `INSERT INTO public.license_agreement_acceptances
       SELECT $1, agreement FROM unnest(ARRAY['enrollment','participation','ferpa']) AS agreement`,
    [learnerId],
  );
  await db.query('INSERT INTO public.handbook_acknowledgments VALUES ($1,true)', [learnerId]);
  await db.query(
    `INSERT INTO public.documents
       SELECT $1, kind, 'approved', 'verified'
       FROM unnest(ARRAY['government_id','social_security_card']) AS kind`,
    [learnerId],
  );
});

afterEach(async () => {
  await db.exec('ROLLBACK');
});

describe('conditional beauty transfer evidence in PostgreSQL', () => {
  it('completes through the deployed onboarding trigger without recursion or lost row state', async () => {
    await db.exec("SET LOCAL max_stack_depth='100kB'");
    await db.exec(`UPDATE public.onboarding_progress SET profile_completed=true,
      agreements_completed=true,handbook_acknowledged=true,documents_uploaded=true`);
    expect(
      (await db.query('SELECT is_complete,status,completed_at FROM public.onboarding_progress'))
        .rows[0],
    ).toMatchObject({ is_complete: true, status: 'complete', completed_at: expect.any(Date) });
    expect((await db.query('SELECT status FROM public.applications')).rows[0].status).toBe(
      'approved',
    );
  });

  it('does not complete through the trigger while a declared transfer claim lacks evidence', async () => {
    await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
    await db.exec(`UPDATE public.onboarding_progress SET profile_completed=true,
      agreements_completed=true,handbook_acknowledged=true,documents_uploaded=true`);
    expect(
      (await db.query('SELECT is_complete,status,completed_at FROM public.onboarding_progress'))
        .rows[0],
    ).toEqual({ is_complete: false, status: 'pending', completed_at: null });
    expect((await db.query('SELECT status FROM public.applications')).rows[0].status).toBe(
      'pending',
    );
  });

  it('does not complete through the trigger without all existing mandatory checks', async () => {
    await db.exec("DELETE FROM public.license_agreement_acceptances WHERE agreement_type='ferpa'");
    await db.exec(`UPDATE public.onboarding_progress SET profile_completed=true,
      agreements_completed=true,handbook_acknowledged=true,documents_uploaded=true`);
    expect(
      (await db.query('SELECT is_complete,status,completed_at FROM public.onboarding_progress'))
        .rows[0],
    ).toEqual({ is_complete: false, status: 'pending', completed_at: null });
  });

  it('completes from a direct RPC when all four onboarding flags were already set', async () => {
    await db.exec('UPDATE public.profiles SET orientation_completed=false');
    await db.exec(`UPDATE public.onboarding_progress SET profile_completed=true,
      agreements_completed=true,handbook_acknowledged=true,documents_uploaded=true`);
    await db.exec('UPDATE public.profiles SET orientation_completed=true');
    const result = await db.query<Requirement>(
      'SELECT * FROM public.verify_enrollment_complete($1)',
      [learnerId],
    );
    expect(completion(result.rows)?.verified).toBe(true);
    expect(
      (await db.query('SELECT is_complete,status,completed_at FROM public.onboarding_progress'))
        .rows[0],
    ).toMatchObject({ is_complete: true, status: 'complete', completed_at: expect.any(Date) });
  });

  it('does not expose the internal security-definer function to authenticated callers', async () => {
    await db.exec('SET LOCAL ROLE authenticated');
    await expect(verify()).rejects.toMatchObject({ code: '42501' });
  });

  it('reproduces the original zero-hour blocker before applying the repair', async () => {
    await db.exec(original);
    const before = await verify();
    expect(transferRequirement(before)).toMatchObject({ status: 'missing', verified: false });
    expect(completion(before)?.verified).toBe(false);

    await db.exec(repair);
    const after = await verify();
    expect(transferRequirement(after)).toMatchObject({ status: 'not_applicable', verified: true });
    expect(completion(after)?.verified).toBe(true);
  });

  it.each(beautyPrograms)(
    'does not require transfer evidence for zero-hour %s learners',
    async (slug) => {
      await db.query('UPDATE public.program_enrollments SET program_slug=$1', [slug]);
      const rows = await verify();
      expect(transferRequirement(rows)).toMatchObject({ status: 'not_applicable', verified: true });
      expect(completion(rows)?.status).toBe('APPROVED');
      expect((await db.query('SELECT count(*)::int AS n FROM public.documents')).rows[0].n).toBe(2);
    },
  );

  it('recognizes student_id-only enrollment ownership', async () => {
    await db.query('UPDATE public.program_enrollments SET student_id=user_id,user_id=NULL');
    expect(transferRequirement(await verify())?.status).toBe('not_applicable');
  });

  it('keeps positive student_id-only claims subject to reviewed evidence', async () => {
    await db.query(
      'UPDATE public.program_enrollments SET student_id=user_id,user_id=NULL,transfer_hours=125',
    );
    expect(transferRequirement(await verify())?.verified).toBe(false);
    await addTransferEvidence('transfer_hours_documentation', 'approved');
    expect(transferRequirement(await verify())?.verified).toBe(true);
  });

  it.each(beautyPrograms)(
    'keeps positive transfer claims blocked without evidence for %s',
    async (slug) => {
      await db.query('UPDATE public.program_enrollments SET program_slug=$1,transfer_hours=125', [
        slug,
      ]);
      const rows = await verify();
      expect(transferRequirement(rows)).toMatchObject({ status: 'missing', verified: false });
      expect(completion(rows)?.verified).toBe(false);
      expect((await db.query('SELECT status FROM public.applications')).rows[0].status).toBe(
        'pending',
      );
    },
  );

  it.each(['transfer_hours_documentation', 'transfer_hours'])(
    'accepts reviewed evidence using %s without changing transfer credits',
    async (documentType) => {
      await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
      await addTransferEvidence(documentType, 'approved');
      const rows = await verify();
      expect(transferRequirement(rows)).toMatchObject({ status: 'verified', verified: true });
      expect(completion(rows)?.verified).toBe(true);
      expect(
        (await db.query('SELECT transfer_hours::int AS hours FROM public.program_enrollments'))
          .rows[0].hours,
      ).toBe(125);
    },
  );

  it.each(['approved', 'verified', 'accepted'])(
    'honors verification_status=%s for canonical evidence',
    async (verificationStatus) => {
      await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
      await addTransferEvidence('transfer_hours_documentation', 'pending', verificationStatus);
      expect(transferRequirement(await verify())?.verified).toBe(true);
    },
  );

  it.each(['pending', 'rejected', 'expired'])(
    'does not accept %s evidence for a positive transfer claim',
    async (status) => {
      await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
      await addTransferEvidence('transfer_hours_documentation', status);
      expect(transferRequirement(await verify())?.verified).toBe(false);
    },
  );

  it('does not let a conflicting approved status override an explicit rejection', async () => {
    await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
    await addTransferEvidence('transfer_hours_documentation', 'approved', 'rejected');
    expect(transferRequirement(await verify())?.verified).toBe(false);
  });

  it('keeps accepted evidence valid when another pending copy exists', async () => {
    await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
    await addTransferEvidence('transfer_hours_documentation', 'approved', 'verified');
    await addTransferEvidence('transfer_hours_documentation', 'pending');
    expect(transferRequirement(await verify())?.verified).toBe(true);
  });

  it('does not count another learner’s accepted evidence', async () => {
    await db.exec('UPDATE public.program_enrollments SET transfer_hours=125');
    await addTransferEvidence('transfer_hours_documentation', 'approved', null, otherId);
    expect(transferRequirement(await verify())?.verified).toBe(false);
  });

  it('does not hide another positive claim behind a zero-hour beauty enrollment', async () => {
    await db.query(
      `INSERT INTO public.program_enrollments(user_id,student_id,program_slug,transfer_hours)
       VALUES (NULL,$1,'other-program',125)`,
      [learnerId],
    );
    expect(transferRequirement(await verify())?.verified).toBe(false);
  });

  it('retains the existing non-beauty legacy evidence behavior', async () => {
    await db.exec("UPDATE public.program_enrollments SET program_slug='other-program'");
    expect(transferRequirement(await verify())?.verified).toBe(false);
    await addTransferEvidence('transfer_hours_documentation', 'approved');
    expect(transferRequirement(await verify())?.verified).toBe(false);
    await addTransferEvidence('transfer_hours', 'pending');
    expect(transferRequirement(await verify())?.verified).toBe(true);
  });

  it('does not waive a missing mandatory agreement when transfer paperwork is not applicable', async () => {
    await db.exec("DELETE FROM public.license_agreement_acceptances WHERE agreement_type='ferpa'");
    const rows = await verify();
    expect(transferRequirement(rows)?.status).toBe('not_applicable');
    expect(rows.find((row) => row.requirement === 'FERPA consent signed')?.verified).toBe(false);
    expect(completion(rows)?.verified).toBe(false);
    expect((await db.query('SELECT status FROM public.applications')).rows[0].status).toBe(
      'pending',
    );
  });

  it('preserves the secured signature and grants and changes no records when applied', async () => {
    const catalogSql = `SELECT proname,proacl,prosecdef,proconfig,pg_get_function_result(oid) AS result
      FROM pg_proc WHERE oid IN ('public.verify_enrollment_complete_internal(uuid)'::regprocedure,
        'public.trg_check_enrollment_approval()'::regprocedure) ORDER BY proname`;
    const wrappersSql = `SELECT pg_get_functiondef('public.verify_enrollment_complete(uuid)'::regprocedure) AS outer_wrapper,
      pg_get_functiondef('rpc_private.verify_enrollment_complete(uuid)'::regprocedure) AS authorization_wrapper`;
    const recordsSql = `SELECT
      (SELECT jsonb_agg(to_jsonb(p)) FROM public.profiles p) AS profiles,
      (SELECT jsonb_agg(to_jsonb(e)) FROM public.program_enrollments e) AS enrollments,
      (SELECT jsonb_agg(to_jsonb(d)) FROM public.documents d) AS documents,
      (SELECT jsonb_agg(to_jsonb(a)) FROM public.applications a) AS applications,
      (SELECT jsonb_agg(to_jsonb(o)) FROM public.onboarding_progress o) AS onboarding`;
    const beforeCatalog = (await db.query(catalogSql)).rows;
    const beforeWrappers = (await db.query(wrappersSql)).rows;
    const beforeRecords = (await db.query(recordsSql)).rows;
    await db.exec(repair);
    expect((await db.query(catalogSql)).rows).toEqual(beforeCatalog);
    expect((await db.query(wrappersSql)).rows).toEqual(beforeWrappers);
    expect((await db.query(recordsSql)).rows).toEqual(beforeRecords);
    const privileges = await db.query(`SELECT
      has_function_privilege('anon','public.verify_enrollment_complete_internal(uuid)','EXECUTE') AS anon,
      has_function_privilege('authenticated','public.verify_enrollment_complete_internal(uuid)','EXECUTE') AS authenticated,
      has_function_privilege('service_role','public.verify_enrollment_complete_internal(uuid)','EXECUTE') AS service_role,
      has_function_privilege('authenticated','public.trg_check_enrollment_approval()','EXECUTE') AS trigger_authenticated`);
    expect(privileges.rows[0]).toEqual({
      anon: false,
      authenticated: false,
      service_role: true,
      trigger_authenticated: false,
    });
  });
});


describe('beauty enrollment paperwork in PostgreSQL', () => {
  it('reproduces the old SSN blocker, then approves the valid beauty onboarding without it', async () => {
    await db.exec("DELETE FROM public.documents WHERE document_type = 'social_security_card'");
    expect(completion(await verify())?.verified).toBe(false);
    await db.exec(paperworkRepair);
    const result = await verify();
    expect(result.some((row) => row.requirement === 'Social Security card uploaded')).toBe(false);
    expect(completion(result)?.verified).toBe(true);
  });

  it.each([null, 'stale-slug'])('uses the linked program with stored slug %s', async (storedSlug) => {
    await db.query("INSERT INTO public.programs VALUES ($1,'barber-apprenticeship')", [otherId]);
    await db.query('UPDATE public.program_enrollments SET program_id=$1, program_slug=$2', [otherId, storedSlug]);
    await db.exec("DELETE FROM public.documents WHERE document_type = 'social_security_card'");
    await db.exec(paperworkRepair);
    expect(completion(await verify())?.verified).toBe(true);
  });

  it('keeps an independent non-beauty enrollment from bypassing its verification', async () => {
    await db.exec("DELETE FROM public.documents WHERE document_type = 'social_security_card'");
    await db.query(`INSERT INTO public.program_enrollments
      (user_id, program_slug, transfer_hours, enrollment_state, status)
      VALUES ($1,'medical-assistant',0,'onboarding','pending')`, [learnerId]);
    await db.exec(paperworkRepair);
    expect(completion(await verify())?.verified).toBe(false);
  });

  it('retires stale and newly assigned beauty paperwork while preserving submitted evidence and clinical scopes', async () => {
    await db.query('UPDATE public.program_enrollments SET id=$1', [learnerId]);
    await db.query(`INSERT INTO public.enrollment_requirements
      (enrollment_id, requirement_type, status, evidence_url)
      VALUES ($1,'social_security_card','pending',NULL),
             ($1,'drug_screen','verified','retained-evidence')`, [learnerId]);
    await db.exec(paperworkRepair);
    await db.query(`INSERT INTO public.enrollment_requirements
      (enrollment_id, requirement_type, status)
      VALUES ($1,'drug_test','pending'),($1,'government_id','pending')`, [learnerId]);
    const rows = (await db.query(`SELECT requirement_type,status,evidence_url
      FROM enrollment_requirements ORDER BY requirement_type`)).rows;
    expect(rows).toEqual([
      { requirement_type: 'drug_screen', status: 'verified', evidence_url: 'retained-evidence' },
      { requirement_type: 'drug_test', status: 'not_applicable', evidence_url: null },
      { requirement_type: 'government_id', status: 'pending', evidence_url: null },
      { requirement_type: 'social_security_card', status: 'not_applicable', evidence_url: null },
    ]);
    expect((await db.query(`SELECT public.is_unrelated_learner_enrollment_document(
      'medical-assistant', 'drug_screen') AS retired`)).rows[0]).toEqual({ retired: false });
  });
});


describe('reviewed learner paperwork release readback in PostgreSQL', () => {
  async function readback() {
    return (await db.query(learnerPaperworkQuery)).rows[0].learner_paperwork_state;
  }
  it('accepts the exact installed migration', async () => {
    await db.exec(paperworkRepair);
    expect(await readback()).toEqual({
      learner_document_guard_enabled: true, learner_document_guard_matches: true,
      learner_document_classifier_matches: true, learner_document_verifier_matches: true,
    });
  });
  it('detects a no-op guard even when the enabled trigger keeps its name', async () => {
    await db.exec(paperworkRepair);
    await db.exec(`CREATE OR REPLACE FUNCTION public.retire_unrelated_learner_enrollment_document()
      RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$`);
    expect(await readback()).toMatchObject({learner_document_guard_enabled:true,learner_document_guard_matches:false});
  });
  it('detects a classifier that stops retiring irrelevant requirements', async () => {
    await db.exec(paperworkRepair);
    await db.exec(`CREATE OR REPLACE FUNCTION public.is_unrelated_learner_enrollment_document(enrollment_program text,document_type text)
      RETURNS boolean LANGUAGE sql AS $$ SELECT false $$`);
    expect(await readback()).toMatchObject({learner_document_classifier_matches:false});
  });
  it.each([
    ['AFTER INSERT OR UPDATE', ''],
    ['BEFORE INSERT', ''],
    ['BEFORE UPDATE', ''],
    ['BEFORE INSERT OR UPDATE OF status', ''],
    ['BEFORE INSERT OR UPDATE OF enrollment_id, requirement_type, status', "WHEN (NEW.status = 'never')"],
  ])('rejects drifted trigger events, timing, columns or conditions: %s', async (events, condition) => {
    await db.exec(paperworkRepair);
    await db.exec(`DROP TRIGGER retire_unrelated_learner_enrollment_document ON public.enrollment_requirements;
      CREATE TRIGGER retire_unrelated_learner_enrollment_document ${events} ON public.enrollment_requirements
      FOR EACH ROW ${condition}
      EXECUTE FUNCTION public.retire_unrelated_learner_enrollment_document()`);
    expect(await readback()).toMatchObject({learner_document_guard_enabled:false});
  });
});
