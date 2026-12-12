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
 assert.equal(Object.keys(tables).length,11);
 assert.equal(tables.events,'id,title,slug,description,location,starts_at,ends_at,registration_url,is_published,updated_at');
 assert.equal(tables.contact_submissions,'id,name,email,phone,company,message,status,created_at');
 assert.equal(tables.quiz_responses,'id,name,email,scores,result,answers,created_at,consent_to_contact');
 assert.match(tables.academy_practice,/academy_lessons[(]title,academy_courses[(]title[)][)]/);
});
test('a rejected schema probe stops immediately and reports only table and failure category',async()=>{
 for(const [status,reason] of [[400,'schema migrations'],[403,'runtime access'],[503,'service availability'],[0,'timeout'],[-1,'transport error']]){
  const reached=[];
  await assert.rejects(verifyLegacy83Runtime({SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture'},async url=>{
   const table=new URL(url).pathname.split('/').at(-1);
   reached.push(table);
   if(table!=='academy_practice')return {ok:true};
   if(status<=0)throw Object.assign(Error('sb_secret_fixture'),{name:status===0?'TimeoutError':'TypeError'});
   return {ok:false,status,statusText:'sb_secret_fixture'};
  }),error=>{
   assert.ok(error.message.includes('academy_practice'));
   assert.ok(error.message.includes(reason));
   if(status>0)assert.ok(error.message.includes('HTTP '+status));
   assert.ok(!error.message.includes('sb_secret_fixture'));
   return true;
  });
  assert.deepEqual(reached,['academy_courses','academy_lessons','academy_practice']);
 }
});
function requireSuccessGates(workflow){
 // All protected steps must use GitHub's implicit success() condition in the same job.
 const steps=workflow.split(/^      - /m);
 const index=needle=>steps.findIndex(s=>s.includes(needle));
 const check=index('await verifyLegacy83Runtime(runtimeConfig);');
 const build=index('docker build'),deploy=index('node scripts/gcp/deploy-legacy83-website.mjs');
 assert.ok(check>0&&build>check&&deploy>build);
 assert.match(steps[check],/set -euo pipefail/);
 assert.doesNotMatch(workflow,/continue-on-error\s*:/);
 for(const step of steps.slice(check,deploy+1)){
  assert.doesNotMatch(step,/^(?:        )?(?:if|continue-on-error)\s*:/m);
  assert.doesNotMatch(step,/^  [\w-]+:\s*$/m);
 }
}
test('image build and traffic switch require successful preflight in the same workflow job',async()=>{
 const {readFileSync}=await import('node:fs');
 const workflow=readFileSync(new URL('../../.github/workflows/legacy83-google-release.yml',import.meta.url),'utf8');
 requireSuccessGates(workflow);
 for(const step of ['Build and upload the isolated customer image','Deploy and verify the isolated Google website host']){
  for(const condition of ['if: always()','if: failure()','continue-on-error: true']){
   const unsafe=workflow.replace('- name: '+step,'- name: '+step+'\n        '+condition);
   assert.notEqual(unsafe,workflow);
   assert.throws(()=>requireSuccessGates(unsafe));
  }
 }
});
