import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
let fixture;
const stages=[];
function stage(name, value){stages.push(name);if(fixture.pause!==name)return Promise.resolve(value);fixture.started();return fixture.wait.then(()=>value);}
const tenant={websiteId:'legacy',subdomain:'legacy83-preview'};
const site={id:'legacy',siteName:'Legacy 83',config:{}};
globalThis.__tenantParisDeadlineTest={
 NextResponse:{json(body,options){return {body,status:options?.status||200};}},
 applyRateLimit(){return stage('rate',null);},resolvePublishedTenantFromRequest(){return stage('tenant',tenant);},
 requireAdminClient(){return stage('client',{from(table){assert.equal(table,'website_paris_workspaces');return {select(){return this;},eq(key,value){assert.equal(key,'website_id');assert.equal(value,'legacy');return this;},maybeSingle(){return stage('workspace',{data:{enabled:true}});}};}});},
 loadPublishedSiteBySubdomain(slug){assert.equal(slug,tenant.subdomain);return stage('site',site);},
 tenantServiceListAnswer(_config,_name,message){return message==='menu'?'Services listed on this website include Planning.':null;},
 buildTenantParisPublicReference(){return 'Planning';},
 hydrateProcessEnv(){return stage('hydrate',undefined);},
 aiChat(options){assert.equal(options.providerPolicy,'owned-only');fixture.signal=options.signal;return stage('inference',{content:'Planning'});},
};
const source=await fs.readFile(new URL('../apps/marketing/app/api/tenant-sites/paris/route.ts', import.meta.url),'utf8');
const rewritten=source.replace(/^import .* from .*;$/gm,'').replace('export const runtime','const {NextResponse,applyRateLimit,resolvePublishedTenantFromRequest,requireAdminClient,loadPublishedSiteBySubdomain,hydrateProcessEnv,aiChat,buildTenantParisPublicReference,tenantServiceListAnswer}=globalThis.__tenantParisDeadlineTest;\nexport const runtime');
const route=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(rewritten)).toString('base64'));
function setup(pause){let release,started;const ready=new Promise(r=>{started=r});fixture={pause,started,ready,wait:new Promise(r=>{release=r})};stages.length=0;return release;}
function request(signal,message='menu'){return {signal,json(){return stage('body',{message});}};}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
for(const name of ['rate','tenant','body','client','workspace','site'])test('aborted '+name+' lookup responds and never advances after late completion',{timeout:2000},async()=>{
 const release=setup(name);const controller=new AbortController();const pending=route.POST(request(controller.signal));
 await fixture.ready;controller.abort();
 const result=await Promise.race([pending,wait(35).then(()=>null)]);const before=stages.slice();release();await pending;await wait(1);
 assert.equal(result?.status,503);assert.deepEqual(stages,before);assert.ok(!stages.includes('inference'));
});
test('slow setup inside budget still returns a direct published answer',{timeout:2000},async()=>{const release=setup('site');const controller=new AbortController();const pending=route.POST(request(controller.signal));await fixture.ready;release();const result=await pending;assert.equal(result.status,200);assert.equal(result.body.source,'website');assert.ok(!stages.includes('inference'));});
test('slow setup within deadline still permits owned inference',{timeout:2000},async()=>{const release=setup('site');const controller=new AbortController();const pending=route.POST(request(controller.signal,'consultation'));await fixture.ready;release();assert.equal((await pending).status,200);assert.ok(stages.includes('inference'));assert.ok(!fixture.signal.aborted);});
test('timed-out setup cannot leak a late direct menu',{timeout:2000},async t=>{const release=setup('site');const deadline=new AbortController();t.mock.method(AbortSignal,'timeout',()=>deadline.signal);const pending=route.POST(request(new AbortController().signal));await fixture.ready;deadline.abort(new DOMException('deadline','TimeoutError'));const result=await Promise.race([pending,wait(35).then(()=>null)]);release();await pending;assert.equal(result?.status,503);});
test('disconnect during inference still cancels owned request',{timeout:2000},async()=>{const release=setup('inference');const controller=new AbortController();const pending=route.POST(request(controller.signal,'consultation'));await fixture.ready;controller.abort();assert.equal((await pending).status,503);assert.equal(fixture.signal.aborted,true);release();});
