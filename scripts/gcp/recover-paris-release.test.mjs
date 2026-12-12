import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {recover} from './recover-paris-release.mjs';

const sha = 'a'.repeat(40);
const env = {GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms', GITHUB_REF:'refs/heads/main',
  GITHUB_EVENT_NAME:'schedule', GITHUB_SHA:sha, GH_TOKEN:'test', GOOGLE_RELEASE_HOLD:'false'};
function fixture(mode) {
  const writes = [];
  let reads = 0, controllers = 0;
  const run = {name:'CI', head_branch:'main', event:'push', path:'.github/workflows/ci.yml',
    head_repository:{full_name:env.GITHUB_REPOSITORY}, head_sha:sha, id:5,
    status:mode === 'pending' ? 'queued':'completed', conclusion:mode === 'failed' ? 'failure':'success'};
  const list = rows => Response.json({total_count:rows.length,workflow_runs:rows});
  async function request(url, options) {
    if (options.method === 'POST') {
      writes.push([url.split('/').at(-2),JSON.parse(options.body)]);
      return new Response(null,{status:mode === 'denied' ? 403:204});
    }
    if (url.endsWith('git/ref/heads/main'))
      return Response.json({object:{sha:mode === 'moved' ? 'b'.repeat(40):sha}});
    if (url.includes('/tags/')) return new Response(null,{status:mode==='unknown' ? 500:404});
    if (url.includes('/release-approved-google-web.yml/runs?')) {
      if (mode === 'partial') return Response.json({total_count:1,workflow_runs:[]});
      return list(mode === 'owned' || (mode === 'race' && ++controllers===2) ? [{head_sha:sha}]:[]);
    }
    if (url.includes('/ci.yml/runs?'))
      return list(mode === 'missing' || (mode === 'changed' && ++reads===1) ? []:[run]);
    if (url.includes('/runs/5/jobs?')) return Response.json({jobs:[{name:'CI Required Gate',
      status:'completed',conclusion:mode === 'badgate' ? 'failure':'success'}]});
    throw Error(url);
  }
  return {writes, call:(patch={})=>recover({env:{...env,...patch},request})};
}

for (const [mode,file] of [['missing','ci.yml'],['green','release-approved-google-web.yml']])
  test('restores only '+file,async()=>{
    const f=fixture(mode);
    assert.equal((await f.call()).deploymentVerified,false);
    assert.deepEqual(f.writes,[[file,{ref:'main',inputs:{requested_sha:sha}}]]);
  });
for (const mode of ['held','moved','pending','owned','race','changed'])
  test('no dispatch for '+mode,async()=>{
    const f=fixture(mode);
    await f.call(mode==='held'?{GOOGLE_RELEASE_HOLD:undefined}:{});
    assert.deepEqual(f.writes,[]);
  });
for (const [mode,reason] of [['unknown',/REFERENCE_READ/],['partial',/INCOMPLETE/],['failed',/CI_FAILED/],
  ['badgate',/GATE_FAILED/],['untrusted',/UNTRUSTED/],['denied',/HTTP_403/]])
  test('fails closed for '+mode,async()=>{
    const f=fixture(mode);
    await assert.rejects(f.call(mode==='untrusted'?{GITHUB_EVENT_NAME:'pull_request'}:{}),reason);
    assert.equal(f.writes.length,mode==='denied'?1:0);
  });
test('recovery shares controller serialization without cloud or database credentials',()=>{
  const workflow = name=>readFileSync(new URL('../../.github/workflows/'+name+'.yml',import.meta.url),'utf8');
  const recovery=workflow('paris-release-recovery');
  for (const file of [recovery,workflow('release-approved-google-web')])
    assert.match(file,/group: google-approved-web-release-controller\s+cancel-in-progress: false\s+queue: max/);
  assert.doesNotMatch(recovery,/secrets\.|id-token:|contents: write/);
});
