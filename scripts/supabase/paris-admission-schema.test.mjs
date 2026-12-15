import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { parisAdmissionMigration, parisAdmissionQaPrerequisites,
  parisAdmissionSchemaQuery, requireParisAdmissionSchema } from './paris-admission-schema.mjs';

test('reviewed admission readback proves the actual private catalog and preserves existing repair state', async t => {
  const db = new PGlite();
  const read = async () => (await db.query(parisAdmissionSchemaQuery)).rows[0].paris_admission_schema_state;
  const install = async (file, expectedSha) => {
    const source = await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url));
    assert.equal(createHash('sha256').update(source).digest('hex'), expectedSha);
    await db.exec(source.toString('utf8'));
  };
  const rejectsMutation = async (sql, key) => {
    await db.exec('begin');
    try {
      await db.exec(sql);
      const broken = await read();
      assert.equal(broken[key], false);
      assert.throws(() => requireParisAdmissionSchema(broken), /PARIS_ADMISSION_SCHEMA_READBACK_FAILED/);
    } finally { await db.exec('rollback'); }
    requireParisAdmissionSchema(await read());
  };
  try {
    await db.exec(await readFile(new URL('../../tests/database/fixtures/paris-single-repair-admission.sql', import.meta.url), 'utf8'));
    for (const prerequisite of parisAdmissionQaPrerequisites) await install(prerequisite.file, prerequisite.sha256);
    await db.exec(`insert into auth.users values('11111111-1111-4111-8111-111111111111');
      insert into public.profiles values('11111111-1111-4111-8111-111111111111','admin');
      insert into public.paris_autopilot_policy(id,actor_id,enabled) values(true,'11111111-1111-4111-8111-111111111111',false);
      insert into public.paris_code_repairs(id,actor_id,fingerprint,goal,candidate)
      values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111',
        'preserve-before-admission-migration','Preserve this synthetic existing repair.','{"unchanged":true}');`);
    const existing = async () => ({
      policy: (await db.query('select * from public.paris_autopilot_policy')).rows,
      repairs: (await db.query('select * from public.paris_code_repairs')).rows,
    });
    const before = await existing();
    assert.throws(() => requireParisAdmissionSchema(undefined), /PARIS_ADMISSION_SCHEMA_READBACK_FAILED/);
    const absent = await read();
    assert.equal(absent.table, false);
    assert.throws(() => requireParisAdmissionSchema(absent), /PARIS_ADMISSION_SCHEMA_READBACK_FAILED/);
    await install(`${parisAdmissionMigration.version}_${parisAdmissionMigration.name}.sql`, parisAdmissionMigration.sha256);
    const installed = await read();
    assert.deepEqual(installed, { table:true, functions:true, columns:true, constraints:true, indexes:true, dependencies:true });
    requireParisAdmissionSchema(installed);
    assert.deepEqual(await existing(), before);
    assert.equal((await db.query('select count(*)::integer n from public.paris_repair_admissions')).rows[0].n, 0);

    await t.test('public table or RPC grants and extra service privileges block release', async () => {
      await rejectsMutation('grant select on public.paris_repair_admissions to authenticated', 'table');
      await rejectsMutation('grant delete on public.paris_repair_admissions to service_role', 'table');
      await rejectsMutation('grant execute on function public.load_open_paris_repair_admission_v1() to public', 'functions');
    });
    await t.test('changed function bodies, strictness and overloads block release', async () => {
      const original = (await db.query("select pg_get_functiondef('public.load_open_paris_repair_admission_v1()'::regprocedure) definition")).rows[0].definition;
      assert.ok(original.includes('return to_jsonb(a);'));
      await rejectsMutation(original.replace('return to_jsonb(a);', 'return null;'), 'functions');
      await rejectsMutation('alter function public.check_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,text) strict', 'functions');
      await rejectsMutation("create function public.load_open_paris_repair_admission_v1(integer) returns jsonb language sql as $$ select null::jsonb $$", 'functions');
    });
    await t.test('nullable ownership, weakened binding constraints and added RLS policy block release', async () => {
      await rejectsMutation('alter table public.paris_repair_admissions alter actor_id drop not null', 'columns');
      await rejectsMutation('alter table public.paris_repair_admissions drop constraint paris_repair_admissions_check2; alter table public.paris_repair_admissions add constraint paris_repair_admissions_check2 check(true)', 'constraints');
      await rejectsMutation('create policy exposed_admission on public.paris_repair_admissions for select using(true)', 'table');
    });
    await t.test('both admission indexes and the existing global active-repair index are mandatory', async () => {
      for (const name of ['paris_repair_admissions_one_open','paris_repair_admissions_one_dispatch_per_attempt','paris_code_repairs_one_active']) {
        await rejectsMutation(`drop index public.${name}`, 'indexes');
      }
    });
    await t.test('dropping an existing source dependency blocks publication', async () => {
      await rejectsMutation('alter table public.ultimate_course_builds drop profile', 'dependencies');
    });
  } finally { await db.close(); }
});
