import test from 'node:test';
import assert from 'node:assert/strict';
import {auditE2EServiceConfiguration, auditE2EApplicationDocumentSchema, auditE2EDatabaseSecurity, auditE2EPublicCatalog} from '../../scripts/qa/verify-e2e-service-config.mjs';

function testEnv() {
  const keys=['NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY',
    'TEST_ADMIN_EMAIL','TEST_ADMIN_PASSWORD','TEST_STUDENT_EMAIL','TEST_STUDENT_PASSWORD',
    'TEST_PROGRAM_HOLDER_EMAIL','TEST_PROGRAM_HOLDER_PASSWORD',
    'E2E_ADMIN_EMAIL','E2E_ADMIN_PASSWORD',
    'E2E_PROGRAM_HOLDER_EMAIL','E2E_PROGRAM_HOLDER_PASSWORD',
    'E2E_HOST_SHOP_EMAIL','E2E_HOST_SHOP_PASSWORD',
    'E2E_APPRENTICE_EMAIL','E2E_APPRENTICE_PASSWORD',
    'E2E_EMPLOYER_EMAIL','E2E_EMPLOYER_PASSWORD',
    'E2E_INSTRUCTOR_EMAIL','E2E_INSTRUCTOR_PASSWORD',
    'E2E_STAFF_EMAIL','E2E_STAFF_PASSWORD',
    'E2E_CASE_MANAGER_EMAIL','E2E_CASE_MANAGER_PASSWORD'];
  return {NEXT_PUBLIC_SUPABASE_URL:'https://separate-e2e-qa.supabase.co',
    ...Object.fromEntries(keys.map(k=>[k,'fixture-not-a-secret']))};
}
test('isolated QA and matching identities pass preflight without network requests',()=>{
  assert.deepEqual(auditE2EServiceConfiguration(testEnv()),{ok:true,missing:[],failures:[]});
});
test('database validation can run before disposable credentials are provisioned',()=>{
  const env={
    NEXT_PUBLIC_SUPABASE_URL:'https://isdgjcdabhxxozarmxta.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY:'anon-fixture',
    SUPABASE_SERVICE_ROLE_KEY:'service-fixture',
  };
  assert.equal(auditE2EServiceConfiguration(env,{infrastructureOnly:true}).ok,true);
  assert.ok(auditE2EServiceConfiguration(env).missing.includes('E2E_HOST_SHOP_PASSWORD'));
  const production={...env,NEXT_PUBLIC_SUPABASE_URL:'https://cuxzzpsyufcewtmicszk.supabase.co'};
  assert.ok(auditE2EServiceConfiguration(production,{infrastructureOnly:true}).failures.includes('E2E_LOCAL_TESTS_TARGET_PRODUCTION_SUPABASE'));
});
test('missing authenticated Admin credentials fail immediately, not after hours of redirects',()=>{
  const env=testEnv();delete env.TEST_ADMIN_PASSWORD;
  const res=auditE2EServiceConfiguration(env);
  assert.equal(res.ok,false);
  assert.ok(res.missing.includes('TEST_ADMIN_PASSWORD'));
});
test('local dev E2E never uses the production student database',()=>{
  const res=auditE2EServiceConfiguration({...testEnv(),NEXT_PUBLIC_SUPABASE_URL:'https://cuxzzpsyufcewtmicszk.supabase.co'});
  assert.ok(res.failures.includes('E2E_LOCAL_TESTS_TARGET_PRODUCTION_SUPABASE'));
});
test('public URL override does not masquerade as three isolated test servers',()=>{
  const res=auditE2EServiceConfiguration({...testEnv(),PLAYWRIGHT_BASE_URL:'https://www.elevateforhumanity.org'});
  assert.ok(res.failures.some(e=>e.endsWith('PLAYWRIGHT_BASE_URL')));
});
test('full test gate rejects silent Marketing-only app-selection overrides',()=>{
  const res=auditE2EServiceConfiguration({...testEnv(),PLAYWRIGHT_APPS:'marketing'});
  assert.equal(res.ok,false);
  assert.ok(res.failures.includes('E2E_FULL_SUITE_APP_SELECTION_OVERRIDE_UNEXPECTED'));
});

const LOCAL_ORIGIN_PINS={
  NEXT_PUBLIC_SITE_URL:'http://localhost:3000',
  NEXT_PUBLIC_MARKETING_URL:'http://localhost:3000',
  NEXT_PUBLIC_ADMIN_URL:'http://localhost:3001',
  NEXT_PUBLIC_LMS_URL:'http://localhost:3002',
  NEXT_PUBLIC_APP_URL:'http://localhost:3002',
};
test('CI runs pass preflight when every app origin is pinned to the local servers',()=>{
  const res=auditE2EServiceConfiguration({...testEnv(),CI:'true',...LOCAL_ORIGIN_PINS});
  assert.deepEqual(res,{ok:true,missing:[],failures:[]});
});
test('CI runs fail preflight when a local origin pin is missing or points at production',()=>{
  const missingPins=auditE2EServiceConfiguration({...testEnv(),CI:'true'});
  assert.equal(missingPins.ok,false);
  for (const key of Object.keys(LOCAL_ORIGIN_PINS)) {
    assert.ok(missingPins.failures.includes('E2E_LOCAL_SERVER_ORIGIN_PIN_MISSING: '+key), key);
  }
  const leaked=auditE2EServiceConfiguration({...testEnv(),CI:'true',...LOCAL_ORIGIN_PINS,
    NEXT_PUBLIC_MARKETING_URL:'https://www.elevateforhumanity.org'});
  assert.equal(leaked.ok,false);
  assert.deepEqual(leaked.failures,['E2E_LOCAL_SERVER_ORIGIN_PIN_MISSING: NEXT_PUBLIC_MARKETING_URL']);
});
test('local (non-CI) runs are not required to carry the CI origin pins',()=>{
  assert.equal(auditE2EServiceConfiguration(testEnv()).ok,true);
});

function schemaClient(errors = {}) {
  return { from(table) {
    return { select(columns) {
      assert.ok(columns.includes('id'));
      if (table === 'applications') for (const field of ['metadata','transfer_hours_claimed','intake_stage','county_of_residence','household_income','family_size','modality_preference']) assert.ok(columns.split(',').includes(field));
      if (table === 'lesson_progress') for (const field of ['enrollment_id','time_spent_seconds','updated_at']) assert.ok(columns.split(',').includes(field));
      return { async limit(count) {
        assert.equal(count, 0, 'schema preflight must never return applicant documents');
        return { data: [], error: errors[table] || null };
      } };
    } };
  } };
}
test('application document schema is checked without reading records', async () => {
  assert.deepEqual(await auditE2EApplicationDocumentSchema(schemaClient()), { ok: true, failures: [] });
});
test('missing document columns fail before the expensive browser run', async () => {
  const result = await auditE2EApplicationDocumentSchema(schemaClient({ documents: { code: '42703', message: 'column documents.verified does not exist' } }));
  assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: documents (42703)'] });
});
test('missing requirements cannot silently masquerade as an empty checklist', async () => {
  const result = await auditE2EApplicationDocumentSchema(schemaClient({ document_requirements: { code: 'PGRST205' } }));
  assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: document_requirements (PGRST205)'] });
});

test('missing intake metadata and payload columns fail before provisioning or browsers', async () => {
  const result = await auditE2EApplicationDocumentSchema(schemaClient({ applications: { code: '42703' } }));
  assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: applications (42703)'] });
});
test('missing canonical completion fields cannot remain a late browser surprise', async () => {
  const result = await auditE2EApplicationDocumentSchema(schemaClient({ lesson_progress: { code: '42703' } }));
  assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: lesson_progress (42703)'] });
});

test('missing JRI schema fails before privileged fixtures are created', async () => {
  const result = await auditE2EApplicationDocumentSchema(schemaClient({ jri_participants: { code: 'PGRST205' } }));
  assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: jri_participants (PGRST205)'] });
});

test('catalog security preflight accepts only a successful empty findings result', async () => {
  const db = { async rpc(name) {
    assert.equal(name, 'qa_database_security_findings');
    return { data: [], error: null };
  } };
  assert.deepEqual(await auditE2EDatabaseSecurity(db), { ok: true, failures: [] });
});

test('disabled RLS and restored browser grants stop acceptance', async () => {
  const data = [
    { issue: 'QA_PUBLIC_TABLE_RLS_DISABLED', object_name: 'public.future_table' },
    { issue: 'QA_JRI_BROWSER_COLUMN_PRIVILEGES', object_name: 'public.jri_participants:authenticated' },
  ];
  const result = await auditE2EDatabaseSecurity({ rpc: async () => ({ data, error: null }) });
  assert.deepEqual(result, { ok: false, failures: [
    'E2E_DATABASE_SECURITY_INVALID: QA_PUBLIC_TABLE_RLS_DISABLED (public.future_table)',
    'E2E_DATABASE_SECURITY_INVALID: QA_JRI_BROWSER_COLUMN_PRIVILEGES (public.jri_participants:authenticated)',
  ] });
});

test('missing, denied, or failed security RPC never certifies a clean database', async () => {
  for (const error of [{ code: 'PGRST202' }, { code: '42501' }, { message: 'must not log provider details' }]) {
    assert.deepEqual(await auditE2EDatabaseSecurity({ rpc: async () => ({ data: [], error }) }),
      { ok: false, failures: ['E2E_DATABASE_SECURITY_CHECK_UNAVAILABLE'] });
  }
  assert.deepEqual(await auditE2EDatabaseSecurity({ rpc: async () => { throw new Error('must not log secret'); } }),
    { ok: false, failures: ['E2E_DATABASE_SECURITY_CHECK_UNAVAILABLE'] });
});

test('malformed findings cannot masquerade as a clean catalog result', async () => {
  for (const data of [null, {}, [null], [{ issue: 'QA_TEST', object_name: null }], [{ issue: 'QA_TEST', object_name: 'public.table\nforged log' }]]) {
    assert.deepEqual(await auditE2EDatabaseSecurity({ rpc: async () => ({ data, error: null }) }),
      { ok: false, failures: ['E2E_DATABASE_SECURITY_RESULT_INVALID'] });
  }
});

test('rejects a missing notifications relation before portal navigation', async () => {
  const result = await auditE2EApplicationDocumentSchema(schemaClient({ notifications: { code: 'PGRST205' } }));
  assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: notifications (PGRST205)'] });
});

test('browser schema preflight catches all observed missing QA tables and views', async () => {
  for (const table of ['program_integrity','studio_conversations','follow_up_reminders','staff_notifications','email_logs','products','microcourses','microcourse_providers']) {
    const result = await auditE2EApplicationDocumentSchema(schemaClient({ [table]: { code: 'PGRST205' } }));
    assert.deepEqual(result, { ok: false, failures: ['E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: ' + table + ' (PGRST205)'] });
  }
});
test('public-catalog preflight executes the anon RPC without selecting catalog rows', async () => {
  const client = { rpc(name) {
    assert.equal(name, 'get_public_microcourse_catalog');
    return { async limit(n) { assert.equal(n, 0); return { data: [], error: null }; } };
  } };
  assert.deepEqual(await auditE2EPublicCatalog(client), { ok: true, failures: [] });
});
test('missing, denied or malformed public catalog RPC fails preflight', async () => {
  for (const result of [{data: null,error:{code:'PGRST202'}},{data:[],error:{code:'42501'}},{data:null,error:null},{data:[{}],error:null}]) {
    assert.deepEqual(await auditE2EPublicCatalog({rpc:()=>({limit:async()=>result})}), {ok:false,failures:['E2E_PUBLIC_CATALOG_RPC_UNAVAILABLE']});
  }
});
