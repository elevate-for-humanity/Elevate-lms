import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parisAdmissionMigration, parisAdmissionQaPrerequisites,
  parisAdmissionSchemaQuery, requireParisAdmissionSchema } from './paris-admission-schema.mjs';

const env = process.env;
if (env.PGHOST !== '127.0.0.1' || env.PGDATABASE !== 'paris_admission_schema_qa' || env.PGUSER !== 'postgres' ||
    !/^[1-9]\d{0,4}$/.test(env.PGPORT || '') || Number(env.PGPORT) > 65535 || !env.PGPASSWORD ||
    env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_DB_PASSWORD || env.DATABASE_URL || env.PGSERVICE) {
  throw Error('PARIS_ADMISSION_QA_ISOLATION_REQUIRED');
}
function query(input) {
  const response = spawnSync('psql', ['-X','--no-password','-v','ON_ERROR_STOP=1','-qAt','-1','-f','-'], {
    encoding: 'utf8', input, timeout: 30_000,
    env: { PATH: env.PATH, PGHOST: env.PGHOST, PGPORT: env.PGPORT, PGDATABASE: env.PGDATABASE,
      PGUSER: env.PGUSER, PGPASSWORD: env.PGPASSWORD, PGSSLMODE: 'disable' },
  });
  if (response.status !== 0 || response.error) throw Error('PARIS_ADMISSION_QA_SQL_FAILED');
  return response.stdout.trim();
}
const target = JSON.parse(query("select json_build_object('db',current_database(),'session',session_user,'tables',(select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema')));"));
if (target.db !== 'paris_admission_schema_qa' || target.session !== 'postgres' || Number(target.tables) !== 0) {
  throw Error('PARIS_ADMISSION_QA_NOT_DISPOSABLE');
}
query(await readFile(new URL('../../tests/database/fixtures/paris-single-repair-admission.sql', import.meta.url), 'utf8'));
async function install(file, expectedSha) {
  const sql = await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url));
  if (createHash('sha256').update(sql).digest('hex') !== expectedSha) throw Error('PARIS_ADMISSION_QA_SOURCE_HASH_MISMATCH');
  query(sql.toString('utf8'));
}
for (const prerequisite of parisAdmissionQaPrerequisites) await install(prerequisite.file, prerequisite.sha256);
query(`insert into auth.users values ('11111111-1111-4111-8111-111111111111');
  insert into public.profiles values ('11111111-1111-4111-8111-111111111111','admin');
  insert into public.paris_autopilot_policy(id,actor_id,enabled) values(true,'11111111-1111-4111-8111-111111111111',false);
  insert into public.paris_code_repairs(id,actor_id,fingerprint,goal,candidate)
    values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111',
      'preserve-before-admission-migration','Preserve this synthetic existing repair.','{"unchanged":true}');`);
const existing = `select jsonb_build_object('policy',(select to_jsonb(p) from public.paris_autopilot_policy p where id=true),
  'repair',(select to_jsonb(r) from public.paris_code_repairs r where id='22222222-2222-4222-8222-222222222222'));`;
const before = JSON.parse(query(existing));
assert.throws(() => requireParisAdmissionSchema(JSON.parse(query(parisAdmissionSchemaQuery + ';'))), /PARIS_ADMISSION_SCHEMA_READBACK_FAILED/);
await install(`${parisAdmissionMigration.version}_${parisAdmissionMigration.name}.sql`, parisAdmissionMigration.sha256);
requireParisAdmissionSchema(JSON.parse(query(parisAdmissionSchemaQuery + ';')));
assert.deepEqual(JSON.parse(query(existing)), before);
assert.equal(Number(query('select count(*) from public.paris_repair_admissions;')), 0);
console.log('PARIS_ADMISSION_QA_SCHEMA_VERIFIED');
