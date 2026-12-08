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

test('QA portal bootstrap preserves private, claimable application documents on creation and replay', async t => {
  const source = readFileSync(new URL('../../scripts/qa/qa-portal-e2e-schema-contract.sql', import.meta.url), 'utf8');
  const guard = source.indexOf('BEGIN;');
  const guardEnd = source.indexOf('CREATE SCHEMA IF NOT EXISTS private;');
  const start = source.indexOf('CREATE TABLE IF NOT EXISTS public.documents (');
  const end = source.indexOf('CREATE TABLE IF NOT EXISTS public.program_holder_programs (');
  assert.ok(guard >= 0 && guard < guardEnd && guardEnd < start && start < end);
  const bootstrap = source.slice(guard, guardEnd) + source.slice(start, end) + 'COMMIT;';
  const companion = readFileSync(new URL('../../scripts/qa/qa-application-interview-documents-contract.sql', import.meta.url), 'utf8');
  const staging = readFileSync(new URL('../../scripts/qa/migrations/20261208000958_qa_identity_document_staging_parity.sql', import.meta.url), 'utf8');
  const acceptance = readFileSync(new URL('../../scripts/qa/bootstrap-apprentice-acceptance-20261122.sql', import.meta.url), 'utf8');
  const acceptanceBucket = acceptance.slice(0, acceptance.indexOf('ALTER TABLE public.applications')) + 'COMMIT;';

  const db = new PGlite();
  const owner = '00000000-0000-4000-8000-000000000001';
  const other = '00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA private;
      CREATE TABLE private.qa_environment_identity(project_ref text);
      INSERT INTO private.qa_environment_identity VALUES ('isdgjcdabhxxozarmxta');
      CREATE TABLE public.tenants(slug text);
      INSERT INTO public.tenants VALUES ('elevate-lms-qa');
      CREATE TABLE public.programs(slug text);
      INSERT INTO public.programs VALUES ('hvac-technician');
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      GRANT USAGE ON SCHEMA auth TO authenticated;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      CREATE TABLE storage.objects(bucket_id text, name text);
      CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array($1, '/') $$;
    `);
    await db.query('INSERT INTO auth.users VALUES ($1), ($2)', [owner, other]);
    await t.test('fresh isolated setup stages a private row and only its eventual owner can read it', async () => {
      await db.exec(bootstrap);
      const { rows: [bucket] } = await db.query("SELECT public, file_size_limit::int, allowed_mime_types FROM storage.buckets WHERE id='documents'");
      assert.equal(bucket.public, false);
      assert.equal(bucket.file_size_limit, 10485760);
      assert.deepEqual(bucket.allowed_mime_types.toSorted(), ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
      await db.exec(companion);
      await db.exec(staging);
      await db.exec(`SET ROLE service_role;
        INSERT INTO public.documents(user_id, uploaded_by, application_id, document_type, file_name, file_size, file_size_bytes,
          file_url, file_path, mime_type, status, verification_status, verified, owner_type, owner_id, metadata)
        VALUES (NULL, NULL, NULL, 'photo_id', 'fixture.png', 1, 1, NULL, 'qa-test', 'image/webp', 'pending_review',
          'pending', false, NULL, NULL, '{"identity_part":"front"}'); RESET ROLE;`);
      await db.exec('SET ROLE authenticated');
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [owner]);
      assert.equal((await db.query('SELECT count(*)::int n FROM public.documents')).rows[0].n, 0);
      await assert.rejects(db.query("INSERT INTO public.documents(file_name) VALUES ('denied')"), /permission denied|row-level security/);
      await db.exec('RESET ROLE; SET ROLE service_role');
      await db.query("UPDATE public.documents SET user_id=$1 WHERE file_name='fixture.png'", [owner]);
      await db.exec('RESET ROLE; SET ROLE authenticated');
      assert.deepEqual((await db.query('SELECT file_name FROM public.documents')).rows, [{ file_name: 'fixture.png' }]);
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [other]);
      assert.equal((await db.query('SELECT count(*)::int n FROM public.documents')).rows[0].n, 0);
      await db.exec('RESET ROLE; SET ROLE anon');
      await assert.rejects(db.query('SELECT * FROM public.documents'), /permission denied/);
      await db.exec('RESET ROLE');
    });
    await t.test('replay repairs legacy NOT NULL, preserves existing owners and enforces the user foreign key', async () => {
      await db.exec('ALTER TABLE public.documents ALTER COLUMN user_id SET NOT NULL');
      await db.exec("UPDATE storage.buckets SET file_size_limit=20971520, allowed_mime_types=ARRAY['application/pdf','image/heic'] WHERE id='documents'");
      await db.exec(bootstrap);
      await db.exec(bootstrap);
      const { rows: [bucket] } = await db.query("SELECT public, file_size_limit::int, allowed_mime_types FROM storage.buckets WHERE id='documents'");
      assert.deepEqual(bucket, { public: false, file_size_limit: 20971520, allowed_mime_types: ['application/pdf', 'image/heic', 'image/jpeg', 'image/png', 'image/webp'] });
      await db.exec("INSERT INTO public.documents(file_name) VALUES ('next-fixture.png')");
      assert.deepEqual((await db.query("SELECT user_id FROM public.documents WHERE file_name='fixture.png'")).rows, [{ user_id: owner }]);
      await assert.rejects(db.query("UPDATE public.documents SET user_id=gen_random_uuid() WHERE file_name='next-fixture.png'"), /foreign key/);
    });
    await t.test('both portal and apprentice replay restore WebP for an existing restricted bucket', async () => {
      for (const stage of [bootstrap, acceptanceBucket]) {
        await db.exec("UPDATE storage.buckets SET allowed_mime_types=ARRAY['application/pdf']");
        await db.exec(stage);
        const { rows: [bucket] } = await db.query("SELECT public, allowed_mime_types FROM storage.buckets WHERE id='documents'");
        assert.equal(bucket.public, false);
        assert.deepEqual(bucket.allowed_mime_types, ['application/pdf','image/jpeg','image/png','image/webp']);
      }
    });
    await t.test('identity staging rejects a drifted policy or direct write privilege', async () => {
      for (const drift of [
        "ALTER POLICY qa_documents_owner_read ON public.documents USING (true)",
        "GRANT UPDATE (metadata) ON public.documents TO authenticated",
        "GRANT SELECT (file_path) ON public.documents TO anon",
        "GRANT TRUNCATE ON public.documents TO authenticated",
      ]) {
        await db.exec('BEGIN; ' + drift);
        await assert.rejects(db.exec(staging.slice(staging.indexOf('BEGIN;') + 6)), /QA_DOCUMENTS_ACCESS_BOUNDARY_MISMATCH/);
        await db.exec('ROLLBACK');
      }
    });
    await t.test('wrong project, tenant or unsafe existing bucket prevents the legacy constraint change', async () => {
      await db.exec('DELETE FROM public.documents WHERE user_id IS NULL; ALTER TABLE public.documents ALTER COLUMN user_id SET NOT NULL');
      for (const [change, message] of [
        ["UPDATE private.qa_environment_identity SET project_ref='other-project'", /UNAUTHORIZED_QA_PROJECT_IDENTITY/],
        ["UPDATE public.tenants SET slug='other-tenant'", /ISOLATED_QA_TENANT_REQUIRED/],
        ["UPDATE storage.buckets SET public=true WHERE id='documents'", /PRIVATE_QA_DOCUMENT_BUCKET_REQUIRED/],
        ["UPDATE storage.buckets SET file_size_limit=100 WHERE id='documents'", /PRIVATE_QA_DOCUMENT_BUCKET_REQUIRED/],
      ]) {
        await db.exec('BEGIN; ' + change);
        await assert.rejects(db.exec(bootstrap.slice('BEGIN;'.length)), message);
        await db.exec('ROLLBACK');
        assert.equal((await db.query("SELECT attnotnull FROM pg_attribute WHERE attrelid='public.documents'::regclass AND attname='user_id'")).rows[0].attnotnull, true);
      }
    });
  } finally {
    await db.close();
  }
});
