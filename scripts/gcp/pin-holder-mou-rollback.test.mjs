import assert from 'node:assert/strict';
import test from 'node:test';
import { pinHolderRollback } from './pin-holder-mou-rollback.mjs';
import { holderWriterMarker } from '../supabase/holder-mou-receipt-schema.mjs';

const sha = 'a'.repeat(40);
const previousSha = 'b'.repeat(40);

function fixture(service, options = {}) {
  const name = 'elevate-' + service + '-migration';
  const current = name + '-00102-current';
  const previous = name + '-00101-previous';
  const canonical = service === 'lms' ? 'https://lms.elevateforhumanity.org' : 'https://www.elevateforhumanity.org';
  const tagged = 'https://holder-mou-rollback---' + name + '-qa.us-central1.run.app';
  const commands = [];
  const requests = [];
  let tagRevision = options.existing ? previous : null;
  function run(args) {
    commands.push(args);
    assert.deepEqual(args.slice(0,2), ['run','services']);
    assert.equal(args[3], name);
    assert.ok(args.includes('--project=elegant-racer-299721'));
    assert.ok(args.includes('--region=us-central1'));
    if (args[2] === 'update-traffic') {
      assert.deepEqual(args.slice(6), ['--update-tags=holder-mou-rollback=' + current, '--quiet']);
      tagRevision = options.replacedNewTag ? previous : current;
      return '';
    }
    assert.equal(args[2], 'describe');
    const live = options.split
      ? [{revisionName:current,percent:75},{revisionName:previous,percent:25}]
      : [{revisionName: options.changedAfterTag && tagRevision ? previous : current,percent:100}];
    return JSON.stringify({status:{traffic:tagRevision
      ? [...live,{tag:'holder-mou-rollback',revisionName:tagRevision,url:options.tagUrl ?? tagged}] : live}});
  }
  async function request(url, init) {
    requests.push(url);
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    assert.ok(init.signal instanceof AbortSignal);
    const isPublic = url === canonical + '/api/version';
    assert.ok(isPublic || url === tagged + '/api/version');
    return Response.json({
      service, holderMouWriter:holderWriterMarker,
      revision:isPublic ? current : tagRevision,
      commitSha:!isPublic && tagRevision===previous ? previousSha : sha,
      ...(isPublic ? options.publicVersion : options.tagVersion),
    });
  }
  return {run,request,canonical,tagged,current,previous,commands,requests};
}

for (const service of ['lms','marketing']) {
  test(service + ' pins and verifies the fully serving compatible revision', async () => {
    const f = fixture(service);
    assert.equal(await pinHolderRollback(service,sha,f.run,f.request),f.tagged);
    assert.deepEqual(f.commands.map(args=>args[2]),['describe','update-traffic','describe']);
    assert.deepEqual(f.requests,[f.canonical+'/api/version',f.tagged+'/api/version']);
  });
  test(service + ' retains an existing compatible rollback on its earlier commit', async () => {
    const f = fixture(service,{existing:true});
    assert.equal(await pinHolderRollback(service,sha,f.run,f.request),f.tagged);
    assert.deepEqual(f.commands.map(args=>args[2]),['describe']);
    assert.deepEqual(f.requests,[f.canonical+'/api/version',f.tagged+'/api/version']);
  });
}

test('split traffic is rejected before a writer read or tag mutation', async () => {
  const f=fixture('lms',{split:true});
  await assert.rejects(pinHolderRollback('lms',sha,f.run,f.request),/one accepted revision/);
  assert.deepEqual(f.commands.map(args=>args[2]),['describe']);
  assert.deepEqual(f.requests,[]);
});

test('the serving revision must prove its marker, exact commit and Cloud Run identity', async () => {
  for (const publicVersion of [{holderMouWriter:null},{commitSha:previousSha},{revision:'elevate-lms-migration-different'}]) {
    const f=fixture('lms',{publicVersion});
    await assert.rejects(pinHolderRollback('lms',sha,f.run,f.request),/INCOMPATIBLE|identity disagree/);
    assert.deepEqual(f.commands.map(args=>args[2]),['describe']);
    assert.deepEqual(f.requests,[f.canonical+'/api/version']);
  }
});

test('an older incompatible, foreign, or mismatched tag blocks release without overwriting it', async () => {
  for (const options of [
    {tagVersion:{holderMouWriter:null}},
    {tagVersion:{revision:'elevate-lms-migration-other'}},
    {tagUrl:'https://elsewhere.invalid'},
  ]) {
    const f=fixture('lms',{existing:true,...options});
    await assert.rejects(pinHolderRollback('lms',sha,f.run,f.request),/INCOMPATIBLE|revision disagree|tag is unavailable/);
    assert.deepEqual(f.commands.map(args=>args[2]),['describe']);
    if (options.tagUrl) assert.deepEqual(f.requests,[f.canonical+'/api/version']);
  }
});

test('traffic moving during tag creation invalidates the pin', async () => {
  const f=fixture('marketing',{changedAfterTag:true});
  await assert.rejects(pinHolderRollback('marketing',sha,f.run,f.request),/traffic changed during tagging/);
  assert.deepEqual(f.commands.map(args=>args[2]),['describe','update-traffic','describe']);
  assert.deepEqual(f.requests,[f.canonical+'/api/version']);
});


test('a newly created tag must still pin the requested serving revision', async () => {
  const f=fixture('lms',{replacedNewTag:true});
  await assert.rejects(pinHolderRollback('lms',sha,f.run,f.request),/tag|revision/);
  assert.deepEqual(f.commands.map(args=>args[2]),['describe','update-traffic','describe']);
  assert.deepEqual(f.requests,[f.canonical+'/api/version']);
});

test('a cold rollback read recovers with fresh timeouts and only one tag creation', async () => {
  const f = fixture('lms');
  const signals = new Set();
  const read = async (url, init) => {
    assert.equal(init.method, 'GET');
    if (url.startsWith(f.tagged)) {
      signals.add(init.signal);
      if (signals.size === 1) throw new DOMException('cold start', 'TimeoutError');
      if (signals.size === 2) return new Response('', { status: 503 });
    }
    return f.request(url, init);
  };
  assert.equal(await pinHolderRollback('lms', sha, f.run, read), f.tagged);
  assert.equal(signals.size, 3);
  assert.deepEqual(f.commands.map(args => args[2]), ['describe', 'update-traffic', 'describe']);
});

test('bounded read retries still reject a mismatched rollback without changing it', async () => {
  const f = fixture('marketing', { existing: true, tagVersion: { holderMouWriter: null } });
  let count = 0;
  const read = async (url, init) => {
    if (url.startsWith(f.tagged) && ++count === 1) throw Object.assign(Error(), { cause: {code:'ECONNRESET'} });
    return f.request(url, init);
  };
  await assert.rejects(pinHolderRollback('marketing', sha, f.run, read), /INCOMPATIBLE/);
  assert.equal(count, 2);
  assert.deepEqual(f.commands.map(args => args[2]), ['describe']);
});

test('persistent timeout fails closed and identifies the affected service and surface', async () => {
  const f = fixture('lms', { existing: true });
  let count = 0;
  const read = async (url, init) => {
    if (!url.startsWith(f.tagged)) return f.request(url, init);
    count++;
    throw new DOMException('unavailable', 'TimeoutError');
  };
  await assert.rejects(pinHolderRollback('lms', sha, f.run, read), /HOLDER_WRITER_UNAVAILABLE:lms:rollback:TimeoutError/);
  assert.equal(count, 3);
  assert.deepEqual(f.commands.map(args => args[2]), ['describe']);
});

test('authorization failures, redirects, long Retry-After and malformed data do not retry', async () => {
  for (const response of [
    new Response('', {status:403}), new Response('', {status:302}),
    new Response('', {status:503,headers:{'Retry-After':'60'}}), new Response('not-json'),
  ]) {
    const f = fixture('marketing');
    let count = 0;
    await assert.rejects(pinHolderRollback('marketing', sha, f.run, async () => {
      count++;
      return response;
    }));
    assert.equal(count, 1);
    assert.deepEqual(f.commands.map(args => args[2]), ['describe']);
  }
});
