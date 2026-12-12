import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createCipheriv} from 'node:crypto';
import {decryptLegacy83Runtime,verifyLegacy83Runtime} from './legacy83-runtime-config.mjs';
function fixture(secret){const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);const ciphertext=Buffer.concat([cipher.update(JSON.stringify({SUPABASE_SERVICE_ROLE_KEY:secret})),cipher.final()]);return {key,envelope:{runtimeCredentials:{iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')}}};}
const jwt=claims=>'test.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture';
test('runtime decryption preserves only the dedicated approved server setting',()=>{const secret=jwt({role:'service_role',ref:'vhulnzcfmlnsmoxixjco'}),f=fixture(secret);assert.deepEqual(decryptLegacy83Runtime(f.envelope,f.key),{SUPABASE_SERVICE_ROLE_KEY:secret});});
test('wrong-project, public and malformed credentials cannot be exported to runtime',()=>{for(const secret of ['', 'malformed', 'sb_secret_test'+String.fromCharCode(10)+'INJECT=value',jwt({role:'anon',ref:'vhulnzcfmlnsmoxixjco'}),jwt({role:'service_role',ref:'other'})]){const f=fixture(secret);assert.throws(()=>decryptLegacy83Runtime(f.envelope,f.key));}});
test('missing or tampered runtime payload fails closed',()=>{assert.throws(()=>decryptLegacy83Runtime({},randomBytes(32)));const f=fixture('sb_secret_test');f.envelope.runtimeCredentials.tag=Buffer.alloc(16).toString('base64');assert.throws(()=>decryptLegacy83Runtime(f.envelope,f.key));});
test('runtime connection checks the dedicated database without returning credentials',async()=>{let url,request;const config={SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture'};assert.equal(await verifyLegacy83Runtime(config,async(u,r)=>{url=u;request=r;return {ok:true};}),true);assert.equal(new URL(url).hostname,'vhulnzcfmlnsmoxixjco.supabase.co');assert.equal(request.headers.apikey,config.SUPABASE_SERVICE_ROLE_KEY);assert.ok(!request.headers.Authorization);await assert.rejects(verifyLegacy83Runtime(config,async()=>({ok:false})),/connection failed/);});
test('dedicated review release checks the unified schema without returning records',async()=>{
 const requests=[];
 await verifyLegacy83Runtime({SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture'},async(url,options)=>{
  const target=new URL(url);
  assert.equal(target.origin,'https://vhulnzcfmlnsmoxixjco.supabase.co');
  assert.equal(options.redirect,'error');
  assert.equal(target.searchParams.get('limit'),'0');
  requests.push([target.pathname.split('/').at(-1),target.searchParams.get('select')]);
  return {ok:true};
 });
 const tables=Object.fromEntries(requests);
 assert.ok(tables.academy_lessons.split(',').includes('requires_practice'));
 for(const key of ['user_id','lesson_id','response','submitted','revision','updated_at'])
  assert.ok(tables.academy_practice.split(',').includes(key));
 assert.ok(tables.events && tables.quiz_responses && tables.contact_submissions && tables.academy_courses);
});
test('a missing practice migration stops the release before the current host is changed',async()=>{
 const {readFileSync}=await import('node:fs');
 const workflow=readFileSync(new URL('../../.github/workflows/legacy83-google-release.yml',import.meta.url),'utf8');
 const preflight=workflow.indexOf('await verifyLegacy83Runtime(runtimeConfig)');
 const build=workflow.indexOf('docker build');
 const deploy=workflow.indexOf('node scripts/gcp/deploy-legacy83-website.mjs');
 assert.ok(preflight>0&&build>preflight&&deploy>build);
 assert.doesNotMatch(workflow.slice(0,deploy),/continue-on-error:\s*true/);
 for(const missing of ['academy_lessons','academy_practice']){
  let active='previous';
  await assert.rejects(async()=>{
   await verifyLegacy83Runtime({SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture'},async url=>({
    ok:!new URL(url).pathname.endsWith('/'+missing)
   }));
   active='candidate';
  },new RegExp('connection failed for '+missing));
  assert.equal(active,'previous');
 }
});
