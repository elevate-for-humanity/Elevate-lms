import { verifyAuthFiniteBanQa } from './verify-auth-finite-ban-qa.mjs';
import { recoveryColumnTypes, missingRecoveryColumns, reviewedMigrations } from './reviewed-stabilization-migrations.mjs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parisMigrations,parisCheckpointMigration,parisMergeFenceMigration,parisOwnEngineMigration,parisMergeFenceSchemaQuery,parisOwnEngineSchemaQuery,parisCheckpointSchemaQuery,parisSchemaQuery,parisPolicyQuery,requireParisSchema,requireParisPolicyBaseline} from './paris-schema-gate.mjs';

const env=process.env;
// Only the short-lived local PostgreSQL service in the secret-free QA job.
if(env.PGHOST!=='127.0.0.1'||env.PGDATABASE!=='paris_schema_qa'||env.PGUSER!=='postgres'||
 !/^[1-9]\d{0,4}$/.test(env.PGPORT||'')||!env.PGPASSWORD||
 env.SUPABASE_ACCESS_TOKEN||env.SUPABASE_DB_PASSWORD||env.DATABASE_URL||env.PGSERVICE)throw Error('PARIS_QA_ISOLATION_REQUIRED');
function query(input, expectedError){
 const result=spawnSync('psql',['-X','--no-password','-v','ON_ERROR_STOP=1','-qAt','-1','-f','-'],{
  encoding:'utf8',input,timeout:30000,env:{PATH:env.PATH,PGHOST:env.PGHOST,PGDATABASE:env.PGDATABASE,
   PGUSER:env.PGUSER,PGPASSWORD:env.PGPASSWORD,PGPORT:env.PGPORT,PGSSLMODE:'disable'}
 });
 if(expectedError){
  if(result.error||result.status===0||!result.stderr.includes(expectedError))throw Error('AUTH_QA_EXPECTED_SCOPE_REJECTION');
  return '';
 }
 if(result.status!==0||result.error)throw Error('PARIS_QA_SQL_FAILED');
 return result.stdout.trim();
}
const target=JSON.parse(query("select json_build_object('db',current_database(),'session',session_user,'public_tables',(select count(*) from pg_tables where schemaname='public'));"));
if(target.db!=='paris_schema_qa'||target.session!=='postgres'||Number(target.public_tables)!==0)throw Error('PARIS_QA_NOT_DISPOSABLE');
query(await readFile(new URL('./paris-schema-qa-fixture.sql',import.meta.url),'utf8'));
const pre=JSON.parse(query(parisPolicyQuery+';'));
requireParisPolicyBaseline(pre);
async function install({version,name,sha256}) {
 const sql=await readFile(new URL(`../../supabase/migrations/${version}_${name}.sql`,import.meta.url));
 if(createHash('sha256').update(sql).digest('hex')!==sha256)throw Error('PARIS_QA_SOURCE_HASH_MISMATCH:'+version);
 query(sql.toString('utf8'));
}
for(const migration of parisMigrations) await install(migration);
requireParisSchema(JSON.parse(query(parisSchemaQuery+';')));
requireParisPolicyBaseline(pre,JSON.parse(query(parisPolicyQuery+';')));
query(await readFile(new URL('../../tests/fixtures/paris/checkpoint-qa-overlay.sql',import.meta.url),'utf8'));
await install(parisCheckpointMigration);
requireParisSchema(JSON.parse(query(parisCheckpointSchemaQuery+';')));
query(await readFile(new URL('../../tests/fixtures/paris/checkpoint-qa-regression.sql',import.meta.url),'utf8'));
requireParisPolicyBaseline(pre,JSON.parse(query(parisPolicyQuery+';')));
query("alter table public.paris_code_repairs add status text, add verification jsonb; create table public.paris_autopilot_policy(id boolean primary key,enabled boolean not null); insert into public.paris_autopilot_policy values(true,false);");
await install(parisMergeFenceMigration);
requireParisSchema(JSON.parse(query(parisMergeFenceSchemaQuery+';')));
requireParisPolicyBaseline(pre,JSON.parse(query(parisPolicyQuery+';')));
await install(parisOwnEngineMigration);
requireParisSchema(JSON.parse(query(parisOwnEngineSchemaQuery+';')));
requireParisPolicyBaseline(pre,JSON.parse(query(parisPolicyQuery+';')));
const record=JSON.parse(query(`select json_build_object('records',count(*),'intact',bool_and(fingerprint='existing' and ledger_revision=0)) from public.paris_code_repairs;`));
if(record.records!==1||record.intact!==true)throw Error('PARIS_QA_EXISTING_RECORD_NOT_PRESERVED');

// Exercise the same predicate as the release gate against a disposable catalog.
// Remove or mistype each dependency independently, then restore it.
const brokenCatalog = `(
  select table_schema,table_name,column_name,udt_schema,
    case when mode='mistyped' and (table_name,column_name)=(bad.tbl,bad.col)
      then 'invalid' else udt_name end udt_name
  from fixture
  where mode<>'missing' or (table_name,column_name)<>(bad.tbl,bad.col)
)`;
const faults = query(`with required as (
  select tbl,split_part(field,':',1) col,split_part(field,':',2) typ
  from (${recoveryColumnTypes}) as t(tbl,cols)
  cross join lateral unnest(string_to_array(cols,' ')) as u(field)
), fixture as materialized (
  select 'public'::text table_schema,tbl table_name,col column_name,typ udt_name,
    case when typ='course_status' then 'public' else 'pg_catalog' end udt_schema from required
), trials as (
  select mode, not exists (
    ${missingRecoveryColumns.replace('information_schema.columns',brokenCatalog)}
  ) passed
  from required bad cross join (values ('missing'),('mistyped'),('restored')) faults(mode)
)
select count(*)>=351 and bool_and(passed=(mode='restored')) from trials;`);
if (faults !== 't') throw Error('PARIS_QA_RECOVERY_DEPENDENCY_MUTATION_ESCAPED');
console.log('PARIS_QA_SCHEMA_VERIFIED');

// Native, secret-free Auth recovery rehearsal on the very same disposable
// PostgreSQL service. Never introduce production credentials or identities.
const authRepair = reviewedMigrations.find(m => m.name === 'auth_null_token_repair');
if (!authRepair) throw Error('AUTH_QA_SOURCE_UNREGISTERED');
const authSql = await readFile(new URL(`../../supabase/migrations/${authRepair.version}_${authRepair.name}.sql`, import.meta.url), 'utf8');
if (createHash('sha256').update(authSql).digest('hex') !== authRepair.sha256) throw Error('AUTH_QA_SOURCE_HASH_MISMATCH');
const first = '00000000-0000-0000-0000-000000000101';
const second = '00000000-0000-0000-0000-000000000102';
const other = '00000000-0000-0000-0000-000000000103';
const deleted = '00000000-0000-0000-0000-000000000104';
const scope = /scope_fingerprint IS DISTINCT FROM '([0-9a-f]{32})'/g;
if ([...authSql.matchAll(scope)].length !== 1) throw Error('AUTH_QA_SCOPE_PIN_INVALID');
const syntheticFingerprint = createHash('md5').update([first, second].sort().join(',')).digest('hex');
// Only the exact-scope identifier is substituted for the positive synthetic
// test. The production source itself must reject these fictional IDs.
const fixtureSql = authSql.replace(scope, `scope_fingerprint IS DISTINCT FROM '${syntheticFingerprint}'`);
query(`
  create schema auth;
  create table auth.users (
    id uuid primary key, email text, encrypted_password text, deleted_at timestamptz,
    email_confirmed_at timestamptz, confirmation_token text, recovery_token text,
    email_change_token_new text, email_change text, confirmation_sent_at timestamptz,
    recovery_sent_at timestamptz, email_change_sent_at timestamptz,
    updated_at timestamptz
  );
  create table public.profiles(id uuid primary key, role text not null);
  create table public.auth_qa_enrollments(user_id uuid primary key, progress integer);
  insert into auth.users
  (id,email,encrypted_password,deleted_at,email_confirmed_at,confirmation_token,
   recovery_token,email_change_token_new,email_change,updated_at)
  values
   ('${first}','fixture-one@qa.invalid','fixture-password-one',null,now(),'','','','',now()),
   ('${second}','fixture-two@qa.invalid','fixture-password-two',null,now(),'','','','',now()),
   ('${other}','fixture-other@qa.invalid','untouched-fixture-password',null,now(),'keep-confirm','keep-recovery','keep-change','keep-email',now()),
   ('${deleted}',null,'deleted-fixture',now(),now(),null,null,null,null,now());
  insert into public.profiles values ('${first}','learner'),('${second}','student'),('${other}','student');
  insert into public.auth_qa_enrollments values ('${first}',17),('${second}',91),('${other}',42);
`);
const snapshot = () => query(`select jsonb_build_object('users',(select jsonb_agg(to_jsonb(u) order by id) from auth.users u),
 'profiles',(select jsonb_agg(to_jsonb(p) order by id) from public.profiles p),
 'progress',(select jsonb_agg(to_jsonb(e) order by user_id) from public.auth_qa_enrollments e));`);
const clean = snapshot();
query(authSql);
if (snapshot() !== clean) throw Error('AUTH_QA_CLEAN_NOOP_CHANGED_RECORDS');
query(`update auth.users set confirmation_token=null,recovery_token=null,email_change_token_new=null,email_change=null where id in ('${first}','${second}');`);
const dirty = snapshot();
const expectScope = (sql) => {
  const before = snapshot();
  query(sql, 'AUTH_NULL_TOKEN_REPAIR_SCOPE_CHANGED');
  if (snapshot() !== before) throw Error('AUTH_QA_REJECTED_SCOPE_CHANGED_RECORDS');
};
expectScope(authSql); // the byte-pinned actual production scope rejects fictional UUIDs
query(`update auth.users set recovery_token='active-token' where id='${first}';`);
expectScope(fixtureSql); // mixed null/non-null fields do not qualify
query(`update auth.users set recovery_token=null,recovery_sent_at=now() where id='${first}';`);
expectScope(fixtureSql); // pending recovery must not be overwritten
query(`update auth.users set recovery_sent_at=null where id='${first}'; update public.profiles set role='admin' where id='${second}';`);
expectScope(fixtureSql); // role changes invalidate the repair
query(`update public.profiles set role='student' where id='${second}'; update auth.users set confirmation_token=null where id='${other}';`);
expectScope(fixtureSql); // extra affected user invalidates the whole scope
query(`update auth.users set confirmation_token='keep-confirm' where id='${other}';`);
if (snapshot() !== dirty) throw Error('AUTH_QA_FIXTURE_RESTORE_FAILED');
query(fixtureSql);
if (snapshot() !== clean) throw Error('AUTH_QA_EXACT_FIELDS_OR_RELATED_RECORDS_CHANGED');
query(fixtureSql);
if (snapshot() !== clean) throw Error('AUTH_QA_REPLAY_NOT_IDEMPOTENT');
console.log('AUTH_NULL_TOKEN_REPAIR_NATIVE_QA_VERIFIED');
await verifyAuthFiniteBanQa({query,reviewedMigrations});
