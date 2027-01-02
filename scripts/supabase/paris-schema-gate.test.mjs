import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { parisMigrations, parisCheckpointMigration, parisMergeFenceMigration, parisOwnEngineMigration, parisSchemaQuery, parisCheckpointSchemaQuery, parisMergeFenceSchemaQuery, parisOwnEngineSchemaQuery, requireParisSchema, parisPolicyQuery, requireParisPolicyBaseline } from './paris-schema-gate.mjs';

// Disposable catalog fixture, with no network or production credentials.
test('PARIS changes install in order and preserve existing records and policies', async t => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL('./paris-schema-qa-fixture.sql',import.meta.url),'utf8'));
    const policies=async()=>(await db.query(parisPolicyQuery)).rows[0].paris_policy_state;
    const baseline=await policies();
    requireParisPolicyBaseline(baseline);
    const read = async () => (await db.query(parisSchemaQuery)).rows[0].paris_schema_state;
    const missing = await read();
    assert.throws(() => requireParisSchema(missing), /PARIS_SCHEMA_READBACK_FAILED/);
    for (const {version,name,sha256} of parisMigrations) {
      const sql = await readFile(new URL(`../../supabase/migrations/${version}_${name}.sql`, import.meta.url));
      assert.equal(createHash('sha256').update(sql).digest('hex'),sha256);
      await db.exec(sql.toString());
    }
    const installed = await read();
    assert.deepEqual(installed,{functions:true,columns:true,ledger_trigger:true});
    requireParisSchema(installed);
    requireParisPolicyBaseline(baseline,await policies());
    assert.deepEqual((await db.query('select fingerprint, ledger_revision::int from public.paris_code_repairs')).rows,[{fingerprint:'existing',ledger_revision:0}]);
    assert.equal((await db.query("select count(*)::int n from pg_policies where tablename='paris_code_repairs' and policyname='existing_private_scope'")).rows[0].n,1);
    await t.test('missing trigger or changed permissions block admission', async () => {
      await db.exec('alter table public.paris_code_repairs disable trigger advance_paris_repair_ledger_revision');
      assert.equal((await read()).ledger_trigger,false);
      await db.exec('alter table public.paris_code_repairs enable trigger advance_paris_repair_ledger_revision');
      await db.exec('grant execute on function public.approve_studio_task_atomic_v1(uuid,uuid) to authenticated');
      assert.equal((await read()).functions,false);
    });
  } finally { await db.close(); }
});

// Regression for the Jan 2, 2027 release block: the own-engine error
// rename must arrive through successor 20270103160000 as a distinct gate
// phase. The restored Dec 4 file installs the baseline body the gate
// pins (e134f43d...); only the successor may move the approval body to
// the own-engine pin, and the merge-fence profile must then read false.
test('own-engine successor moves the approval body pin as its own phase', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL('./paris-schema-qa-fixture.sql',import.meta.url),'utf8'));
    const install = async ({version,name,sha256}) => {
      const sql = await readFile(new URL(`../../supabase/migrations/${version}_${name}.sql`, import.meta.url));
      assert.equal(createHash('sha256').update(sql).digest('hex'),sha256);
      await db.exec(sql.toString());
    };
    const read = async query => (await db.query(query)).rows[0].paris_schema_state;
    for (const migration of parisMigrations) await install(migration);
    requireParisSchema(await read(parisSchemaQuery));
    await db.exec(await readFile(new URL('../../tests/fixtures/paris/checkpoint-qa-overlay.sql',import.meta.url),'utf8'));
    await install(parisCheckpointMigration);
    requireParisSchema(await read(parisCheckpointSchemaQuery));
    await db.exec("alter table public.paris_code_repairs add status text, add verification jsonb; create table public.paris_autopilot_policy(id boolean primary key,enabled boolean not null); insert into public.paris_autopilot_policy values(true,false);");
    await install(parisMergeFenceMigration);
    requireParisSchema(await read(parisMergeFenceSchemaQuery));
    await install(parisOwnEngineMigration);
    requireParisSchema(await read(parisOwnEngineSchemaQuery));
    assert.equal((await read(parisMergeFenceSchemaQuery)).functions,false);
  } finally { await db.close(); }
});
