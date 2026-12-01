import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverPublishedMarketingImages } from './recover-marketing-build-storage.mjs';
const registry='us-central1-docker.pkg.dev/elegant-racer-299721/elevate/marketing';
const old='a'.repeat(40), current='b'.repeat(40), unknown='c'.repeat(40);
const id='sha256:'+'d'.repeat(64);
const remote=registry+':'+old, local='elevate-marketing:'+old;
function mock({digest=true, container=false, mismatch=false}={}) {
  const calls=[];
  const docker=args=>{
    calls.push(args);
    if(args[1]==='ls') return [remote,local,registry+':'+current,'elevate-marketing:'+current,registry+':latest','elevate-marketing:'+unknown,'other:'+old].join('\n');
    if(args[1]==='inspect') return args[3]==='{{.Id}}' ? (mismatch&&args[4]===local?'sha256:'+'e'.repeat(64):id) : JSON.stringify(digest?[registry+'@'+id]:[]);
    if(args[0]==='ps') return container?'container-id':'';
    if(args[1]==='rm') return '';
    throw new Error('Unexpected command');
  };
  return {docker,calls};
}
test('reclaims only published prior local Marketing tags without force or remote deletion',()=>{
  const {docker,calls}=mock();
  assert.deepEqual(recoverPublishedMarketingImages(current,docker),[local,remote]);
  assert.deepEqual(calls.filter(a=>a[1]==='rm'),[['image','rm',local],['image','rm',remote]]);
});
for(const options of [{digest:false},{container:true},{mismatch:true}]) test('preserves ambiguous or in-use images '+JSON.stringify(options),()=>{
  const {docker,calls}=mock(options);
  assert.deepEqual(recoverPublishedMarketingImages(current,docker),[]);
  assert.equal(calls.some(a=>a[1]==='rm'),false);
});
test('rejects invalid current commit before touching Docker',()=>{
  const {docker,calls}=mock();
  assert.throws(()=>recoverPublishedMarketingImages('main',docker));
  assert.equal(calls.length,0);
});
