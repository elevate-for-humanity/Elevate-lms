import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {requireMarketingReader,waitForMarketingReader} from './require-marketing-reader.mjs';
const sha='a'.repeat(40), revision='elevate-marketing-migration-reviewed';
function fixture({traffic=[{revisionName:revision,percent:100}], finalTraffic=traffic, health={}, ready={}, immutable=true}={}) {
 let reads=0;const calls=[];
 return {calls,options:{sha,
  read:args=>{calls.push(args);if(args[1]==='revisions')return {spec:{containers:[{image:immutable?'image@sha256:'+'b'.repeat(64):'image:latest'}]}};return {status:{url:'https://elevate-marketing-migration-example.a.run.app',traffic:++reads===1?traffic:finalTraffic}}},
  request:async url=>{calls.push(url);return Response.json(url.includes('/api/health')?{service:'marketing',commit:sha,revision,ready:true,healthy:true,configuration:{ok:true},dependencies:{supabase:{ok:true}},...health}:{service:'marketing',commit:sha,ready:true,...ready})},
 }};
}
test('requires exact public and native serving identity, immutable image, ready dependencies and 100% traffic',async()=>{
 const f=fixture();assert.deepEqual(await requireMarketingReader(f.options),{verified:true,commit:sha,revision,traffic:100});
 assert.equal(f.calls.filter(x=>typeof x==='string').length,4);
 assert.ok(f.calls.some(x=>typeof x==='string'&&x.startsWith('https://www.elevateforhumanity.org/api/ready')));
});
for(const [name,options] of Object.entries({split:{traffic:[{revisionName:revision,percent:99},{revisionName:'old',percent:1}]},unresolved:{traffic:[{percent:100,latestRevision:true}]},wrongSHA:{health:{commit:'c'.repeat(40)}},wrongRevision:{health:{revision:'other'}},unhealthy:{health:{healthy:false}},unready:{ready:{ready:false}},wrongPublicSource:{ready:{commit:'c'.repeat(40)}},mutable:{immutable:false},raced:{finalTraffic:[{revisionName:'other',percent:100}]}})){
 test('denies '+name,async()=>assert.rejects(requireMarketingReader(fixture(options).options),/MARKETING_READER_NOT_READY/));
}
test('network failure fails closed without exposing response body',async()=>{
 const f=fixture();f.options.request=async()=>{throw Error('sensitive')};await assert.rejects(requireMarketingReader(f.options),/^Error: MARKETING_READER_NOT_READY$/);
});
test('bounded controller wait retries only not-ready and never authorization failures',async()=>{
 let pauses=0;await assert.rejects(waitForMarketingReader(fixture({ready:{ready:false}}).options,{attempts:2,pause:async()=>{pauses++}}),/TIMEOUT/);assert.equal(pauses,1);
 const f=fixture();f.options.read=()=>{throw Error('permission_denied')};await assert.rejects(waitForMarketingReader(f.options,{pause:async()=>{throw Error('must not wait')}}),/permission_denied/);
});
test('independent writer activations fail immediately under shared lock; Marketing has no reader dependency',()=>{
 const source=readFileSync(new URL('./activate-tested-public-revision.mjs',import.meta.url),'utf8');const main=source.slice(source.indexOf('if (process.argv[1]'));
 assert.match(main,/CANDIDATE_SERVICE.*!== 'elevate-marketing-migration'/);
 assert.ok(main.indexOf('await requireMarketingReader(')<main.indexOf('await activateTestedRevision('));assert.ok(!main.includes('waitForMarketingReader'));
 const workflow=readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
 assert.ok(!workflow.includes('group: google-runtime-us-central1'));assert.match(workflow,/google-github-actions\/auth@v3/);
});

test('superseded pending reader stops before another pause or poll',async()=>{
 const f=fixture({ready:{ready:false}});let checks=0,pauses=0;
 await assert.rejects(waitForMarketingReader({...f.options,assertCurrentMain:async()=>{
  if(++checks===2)throw Error('RELEASE_MAIN_CHANGED');
 }},{attempts:240,pause:async()=>{pauses++}}),/RELEASE_MAIN_CHANGED/);
 assert.equal(checks,2);assert.equal(pauses,0);
 assert.equal(f.calls.filter(x=>Array.isArray(x)&&x[1]==='services').length,1);
});
test('main advancement during successful reader proof cannot return verified',async()=>{
 const f=fixture();let checks=0;
 await assert.rejects(waitForMarketingReader({...f.options,assertCurrentMain:async()=>{
  if(++checks===2)throw Error('RELEASE_MAIN_CHANGED');
 }}),/RELEASE_MAIN_CHANGED/);
 assert.equal(checks,2);
});
