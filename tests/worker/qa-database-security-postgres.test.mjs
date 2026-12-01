import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const repair = readFileSync(new URL('../../scripts/qa/migrations/20261201151924_qa_jri_rls_and_internal_trigger_security.sql', import.meta.url), 'utf8');
const preflight = readFileSync(new URL('../../scripts/qa/qa-database-security-preflight.sql', import.meta.url), 'utf8');

test('QA security repair and preflight enforce real PostgreSQL privilege boundaries', async t => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA private;
      CREATE TABLE private.qa_environment_identity(project_ref text PRIMARY KEY);
      INSERT INTO private.qa_environment_identity VALUES ('isdgjcdabhxxozarmxta');
      CREATE TABLE public.jri_participants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), elevateforhumanity text,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        status text, user_id uuid, program text, enrolled_at timestamptz, employment_status text
      );
      GRANT ALL ON public.jri_participants TO anon, authenticated, service_role;
      GRANT SELECT (id), UPDATE (status) ON public.jri_participants TO authenticated;
      INSERT INTO public.jri_participants(id,program,status)
        VALUES ('00000000-0000-4000-8000-000000000001','Security regression fixture','pending');
      CREATE FUNCTION public.paris_ledger_deletion_gate() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN RETURN OLD; END; $$;
      CREATE FUNCTION public.route_application_to_program_holder_v1() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN RETURN NEW; END; $$;
      CREATE FUNCTION public.mark_forwarding_settings_changed() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
      CREATE FUNCTION public.normalize_application_contact() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
      CREATE FUNCTION public.update_workone_survey_updated_at() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
      GRANT EXECUTE ON FUNCTION public.paris_ledger_deletion_gate(), public.route_application_to_program_holder_v1()
        TO anon, authenticated, service_role;
    `);
    await db.exec(repair);
    await db.exec(preflight);

    async function transaction(run) {
      await db.exec('BEGIN');
      try { await run(); } finally { await db.exec('ROLLBACK'); }
    }
    async function findings() {
      await db.exec('SET LOCAL ROLE service_role');
      return (await db.query('SELECT * FROM public.qa_database_security_findings()')).rows;
    }

    await t.test('the clean repaired database has zero catalog findings', () => transaction(async () => {
      assert.deepEqual(await findings(), []);
    }));
    await t.test('existing rows survive and the service can read, insert, update and delete', () => transaction(async () => {
      await db.exec('SET LOCAL ROLE service_role');
      assert.equal((await db.query('SELECT count(*)::int AS n FROM public.jri_participants')).rows[0].n, 1);
      await db.exec(`
        INSERT INTO public.jri_participants(id,program)
          VALUES ('00000000-0000-4000-8000-000000000002','Disposable service check');
        UPDATE public.jri_participants SET status='active'
          WHERE id='00000000-0000-4000-8000-000000000002';
      `);
      assert.equal((await db.query("SELECT status FROM public.jri_participants WHERE id='00000000-0000-4000-8000-000000000002'")).rows[0].status, 'active');
      await db.exec("DELETE FROM public.jri_participants WHERE id='00000000-0000-4000-8000-000000000002'");
      assert.equal((await db.query('SELECT count(*)::int AS n FROM public.jri_participants')).rows[0].n, 1);
    }));
    for (const role of ['anon', 'authenticated']) {
      for (const query of [
        'SELECT id FROM public.jri_participants',
        "INSERT INTO public.jri_participants(program) VALUES ('denied')",
        "UPDATE public.jri_participants SET status='denied'",
        'DELETE FROM public.jri_participants',
        'SELECT * FROM public.qa_database_security_findings()',
      ]) {
        await t.test(`${role} cannot ${query.split(' ')[0]} through the protected boundary: ${query.includes('qa_database') ? 'catalog RPC' : 'JRI table'}`, () => transaction(async () => {
          await db.exec(`SET LOCAL ROLE ${role}`);
          await assert.rejects(db.query(query), error => error.code === '42501');
        }));
      }
    }
    await t.test('a newly introduced public table without RLS fails the gate', () => transaction(async () => {
      await db.exec('CREATE TABLE public.unprotected_future_fixture(id uuid)');
      assert.ok((await findings()).some(row => row.issue === 'QA_PUBLIC_TABLE_RLS_DISABLED' && row.object_name === 'public.unprotected_future_fixture'));
    }));
    await t.test('an explicit column grant is detected even without table grants', () => transaction(async () => {
      await db.exec('GRANT SELECT(id) ON public.jri_participants TO authenticated');
      const rows = await findings();
      assert.ok(rows.some(row => row.issue === 'QA_JRI_BROWSER_COLUMN_PRIVILEGES' && row.object_name.endsWith(':authenticated')));
      assert.ok(!rows.some(row => row.issue === 'QA_JRI_BROWSER_TABLE_PRIVILEGES'));
    }));
    await t.test('PUBLIC grants are detected through inherited anon/authenticated access', () => transaction(async () => {
      await db.exec('GRANT SELECT ON public.jri_participants TO PUBLIC');
      const rows = await findings();
      assert.equal(rows.filter(row => row.issue === 'QA_JRI_BROWSER_TABLE_PRIVILEGES').length, 2);
    }));
    await t.test('PostgreSQL MAINTAIN privileges are detected without any read or write grant', () => transaction(async () => {
      await db.exec('GRANT MAINTAIN ON public.jri_participants TO authenticated');
      const rows = await findings();
      assert.ok(rows.some(row => row.issue === 'QA_JRI_BROWSER_TABLE_PRIVILEGES' && row.object_name.endsWith(':authenticated')));
      assert.ok(!rows.some(row => row.issue === 'QA_JRI_BROWSER_COLUMN_PRIVILEGES'));
    }));
    for (const signature of ['public.paris_ledger_deletion_gate()', 'public.route_application_to_program_holder_v1()']) {
      await t.test(`restoring PUBLIC execute on ${signature} is detected for both browser roles`, () => transaction(async () => {
        await db.exec(`GRANT EXECUTE ON FUNCTION ${signature} TO PUBLIC`);
        const rows = await findings();
        assert.equal(rows.filter(row => row.issue === 'QA_INTERNAL_TRIGGER_BROWSER_EXECUTE' && row.object_name.startsWith(signature + ':')).length, 2);
      }));
    }
    for (const signature of ['public.mark_forwarding_settings_changed()', 'public.normalize_application_contact()', 'public.update_workone_survey_updated_at()']) {
      await t.test(`changing the fixed search path on ${signature} fails the gate`, () => transaction(async () => {
        await db.exec(`ALTER FUNCTION ${signature} SET search_path = public`);
        assert.ok((await findings()).some(row => row.issue === 'QA_TRIGGER_SEARCH_PATH_INVALID' && row.object_name === signature));
      }));
    }
    await t.test('removing a function-level search path cannot restore mutable caller defaults', () => transaction(async () => {
      await db.exec('ALTER FUNCTION public.normalize_application_contact() RESET search_path');
      assert.ok((await findings()).some(row => row.issue === 'QA_TRIGGER_SEARCH_PATH_INVALID' && row.object_name === 'public.normalize_application_contact()'));
    }));
    await t.test('a missing protected trigger cannot produce a clean result', () => transaction(async () => {
      await db.exec('DROP FUNCTION public.paris_ledger_deletion_gate()');
      assert.ok((await findings()).some(row => row.issue === 'QA_INTERNAL_TRIGGER_MISSING' && row.object_name === 'public.paris_ledger_deletion_gate()'));
    }));
    await t.test('loss of service write access also fails acceptance', () => transaction(async () => {
      await db.exec('REVOKE INSERT ON public.jri_participants FROM service_role');
      assert.ok((await findings()).some(row => row.issue === 'QA_JRI_SERVICE_PRIVILEGES_MISSING'));
    }));
    await t.test('a future security-definer rewrite of the catalog RPC fails acceptance', () => transaction(async () => {
      await db.exec('ALTER FUNCTION public.qa_database_security_findings() SECURITY DEFINER');
      assert.ok((await findings()).some(row => row.issue === 'QA_SECURITY_RPC_NOT_INVOKER'));
    }));
    await t.test('the check RPC cannot silently regain browser execution', () => transaction(async () => {
      await db.exec('GRANT EXECUTE ON FUNCTION public.qa_database_security_findings() TO authenticated');
      assert.ok((await findings()).some(row => row.issue === 'QA_SECURITY_RPC_BROWSER_EXECUTE'));
    }));
    await t.test('the security stage refuses another project identity', () => transaction(async () => {
      await db.exec("UPDATE private.qa_environment_identity SET project_ref='different-project'");
      await assert.rejects(db.exec(preflight), /refused outside the isolated project/);
    }));
    await t.test('internal trigger execute grants are closed and search paths are fixed', async () => {
      const { rows } = await db.query(`
        SELECT p.proname, p.proconfig,
          has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
          has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proname IN (
          'paris_ledger_deletion_gate','route_application_to_program_holder_v1',
          'mark_forwarding_settings_changed','normalize_application_contact','update_workone_survey_updated_at'
        )
      `);
      assert.equal(rows.length, 5);
      for (const row of rows) {
        assert.ok(row.proconfig.includes('search_path=""'));
        if (['paris_ledger_deletion_gate', 'route_application_to_program_holder_v1'].includes(row.proname)) {
          assert.equal(row.anon_execute, false);
          assert.equal(row.authenticated_execute, false);
        }
      }
    });
  } finally {
    await db.close();
  }
});
