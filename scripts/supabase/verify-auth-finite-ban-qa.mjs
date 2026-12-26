import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const hash=(value, algorithm='sha256')=>createHash(algorithm).update(value).digest('hex');
const ids=['00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000102'];
const other='00000000-0000-0000-0000-000000000103';
const deleted='00000000-0000-0000-0000-000000000104';
const targetDate='2126-12-26 00:00:00+00';
const scopeError='AUTH_FINITE_BAN_REPAIR_SCOPE_CHANGED';
/** Runs after the existing native secret-free auth fixture. query must
 * perform each statement set atomically, reject expected SQL errors and
 * return the exact text returned by the final SELECT. */
export async function verifyAuthFiniteBanQa({query,reviewedMigrations}) {
 const migration=reviewedMigrations.find(item=>item.name==='auth_finite_ban_repair');
 if(!migration)throw Error('AUTH_BAN_QA_SOURCE_UNREGISTERED');
 const source=await readFile(new URL('../../supabase/migrations/'+migration.version+'_'+migration.name+'.sql',import.meta.url),'utf8');
 if(hash(source)!==migration.sha256)throw Error('AUTH_BAN_QA_SOURCE_HASH_MISMATCH');
 const pin=/pinned_id_digests constant text\[\] := ARRAY\[\s*'([0-9a-f]{64})',\s*'([0-9a-f]{64})'\s*\]/g;
 const aggregate=/scope_fingerprint IS DISTINCT FROM '([0-9a-f]{32})'/g;
 if([...source.matchAll(pin)].length!==1 || [...source.matchAll(aggregate)].length!==1)throw Error('AUTH_BAN_QA_SCOPE_PIN_INVALID');
 const fixtureSql=source.replace(pin, "pinned_id_digests constant text[] := ARRAY['"+ids.map(id=>hash(id)).join("','")+"']")
  .replace(aggregate,"scope_fingerprint IS DISTINCT FROM '"+hash(ids.slice().sort().join(','),'md5')+"'");
 const run=async (sql,error)=>query(sql,error);
 await run(`alter table auth.users add column banned_until timestamptz;
 alter table public.profiles add column status text, add column suspended boolean, add column is_active boolean, add column enrollment_status text;
 update public.profiles set role='student',status='archived',suspended=true,is_active=false,enrollment_status='suspended' where id in ('${ids.join("','")}');
 update auth.users set banned_until='infinity'::timestamptz where id='${deleted}';
 update auth.users set banned_until='2035-01-01'::timestamptz where id='${other}';`);
 const snapshot=()=>run(`select jsonb_build_object('users',(select jsonb_agg(to_jsonb(u) order by id) from auth.users u),
  'profiles',(select jsonb_agg(to_jsonb(p) order by id) from public.profiles p),
  'progress',(select jsonb_agg(to_jsonb(e) order by user_id) from public.auth_qa_enrollments e));`);
 const clean=await snapshot();
 await run(source);
 if(await snapshot()!==clean)throw Error('AUTH_BAN_QA_CLEAN_NOOP_CHANGED_RECORDS');
 await run(`update auth.users set banned_until='infinity'::timestamptz where id in ('${ids.join("','")}');`);
 const dirty=await snapshot();
 const reject=async sql=>{
  const before=await snapshot();
  await run(sql,scopeError);
  if(await snapshot()!==before)throw Error('AUTH_BAN_QA_SCOPE_REJECTION_CHANGED_RECORDS');
 };
 await reject(source); // production scope never accepts fictional identities
 for(const [field,bad,good] of [
  ['role',"'admin'","'student'"],['status',"'active'","'archived'"],
  ['suspended','false','true'],['is_active','true','false'],
  ['enrollment_status',"'active'","'suspended'"],
 ]) {
  await run(`update public.profiles set ${field}=${bad} where id='${ids[1]}';`);
  await reject(fixtureSql);
  await run(`update public.profiles set ${field}=${good} where id='${ids[1]}';`);
 }
 await run(`update auth.users set email_confirmed_at=null where id='${ids[1]}';`);
 await reject(fixtureSql);
 // Restore exact prior fixture timestamp to prove no unrelated fields changed.
 const dirtyUser=JSON.parse(dirty).users.find(u=>u.id===ids[1]);
 if(!dirtyUser.email_confirmed_at)throw Error('AUTH_BAN_QA_FIXTURE_INVALID');
 await run(`update auth.users set email_confirmed_at='${dirtyUser.email_confirmed_at}' where id='${ids[1]}';`);
 await run(`update auth.users set banned_until='2036-01-01' where id='${ids[1]}';`);
 await reject(fixtureSql);
 await run(`update auth.users set banned_until='infinity' where id='${ids[1]}';`);
 await run(`update auth.users set banned_until='infinity' where id='${other}';`);
 await reject(fixtureSql);
 await run(`update auth.users set banned_until='2035-01-01' where id='${other}';`);
 if(await snapshot()!==dirty)throw Error('AUTH_BAN_QA_FIXTURE_RESTORE_FAILED');
 await run(fixtureSql);
 const final=await snapshot(),old=JSON.parse(dirty),newState=JSON.parse(final);
 const expectedDate=await run("select to_jsonb('"+targetDate+"'::timestamptz)::text;");
 for(const u of old.users)if(ids.includes(u.id))u.banned_until=JSON.parse(expectedDate);
 if(JSON.stringify(old)!==JSON.stringify(newState))throw Error('AUTH_BAN_QA_OTHER_RECORDS_CHANGED');
 await run(fixtureSql);
 if(await snapshot()!==final)throw Error('AUTH_BAN_QA_REPLAY_CHANGED_RECORDS');
 await run(`update auth.users set banned_until=null where id='${ids[1]}';`);
 await reject(fixtureSql); // previously converted but externally changed is not a clean replay
 console.log('AUTH_FINITE_BAN_REPAIR_NATIVE_QA_VERIFIED');
}
