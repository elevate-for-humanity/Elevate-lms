import { recoveryColumnTypes, missingRecoveryColumns } from './reviewed-stabilization-migrations.mjs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parisMigrations,parisCheckpointMigration,parisMergeFenceMigration,parisMergeFenceSchemaQuery,parisCheckpointSchemaQuery,parisSchemaQuery,parisPolicyQuery,requireParisSchema,requireParisPolicyBaseline} from './paris-schema-gate.mjs';

const env=process.env;
// Only the short-lived local PostgreSQL service in the secret-free QA job.
if(env.PGHOST!=='127.0.0.1'||env.PGDATABASE!=='paris_schema_qa'||env.PGUSER!=='postgres'||
 !/^[1-9]\d{0,4}$/.test(env.PGPORT||'')||!env.PGPASSWORD||
 env.SUPABASE_ACCESS_TOKEN||env.SUPABASE_DB_PASSWORD||env.DATABASE_URL||env.PGSERVICE)throw Error('PARIS_QA_ISOLATION_REQUIRED');
function query(input){
 const result=spawnSync('psql',['-X','--no-password','-v','ON_ERROR_STOP=1','-qAt','-1','-f','-'],{
  encoding:'utf8',input,timeout:30000,env:{PATH:env.PATH,PGHOST:env.PGHOST,PGDATABASE:env.PGDATABASE,
   PGUSER:env.PGUSER,PGPASSWORD:env.PGPASSWORD,PGPORT:env.PGPORT,PGSSLMODE:'disable'}
 });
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
