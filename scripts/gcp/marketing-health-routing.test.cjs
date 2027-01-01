const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { NextRequest } = require('next/server');

function compile(path, imports = {}) {
  const source = fs.readFileSync(path, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => imports[name] || require(name), process, Headers, URL, console });
  return exports;
}
const routing = compile('lib/tenant/middleware-tenant-routing.ts');
const identity = compile('lib/health/public-runtime-service.ts');
const internalOrigin = compile('lib/routing/internal-origin.ts');
const { middleware } = compile('apps/marketing/middleware.ts', {
  '@/lib/invicta/play-distribution': compile('lib/invicta/play-distribution.ts'),
  '@/lib/auth/resolve-session': compile('lib/auth/resolve-session.ts', {
    '@/lib/supabase/auth-errors': compile('lib/supabase/auth-errors.ts'),
  }),
  '@/lib/routing/learner-onboarding-bridge': compile('lib/routing/learner-onboarding-bridge.ts'),
  '@/lib/routing/public-entry-aliases.mjs': compile('lib/routing/public-entry-aliases.mjs'),
  '@/lib/programs/withdrawn-programs.mjs': compile('lib/programs/withdrawn-programs.mjs'),
  '@/lib/health/public-runtime-service': identity,
  '@/lib/tenant/middleware-tenant-routing': routing,
  '@/lib/routing/portal-map': compile('lib/routing/portal-map.ts', {
    './lms-host': compile('lib/routing/lms-host.ts', {
      './internal-origin': internalOrigin,
    }),
    './internal-origin': internalOrigin,
    '@/lib/rbac/role-matrix': compile('lib/rbac/role-matrix.ts'),
  }),
  '@/lib/routing/existence-gate': {
    // The address-correction gate reads the database; this harness
    // exercises public routing without one, so the gate answers with
    // its own fail-safe verdict ('unknown' passes the request through
    // untouched) and never proposes a correction. dynamicProgramSlug
    // is the gate's one pure helper and is mirrored exactly, coded
    // segments included.
    checkTenantPage: async () => 'unknown',
    checkProgramPage: async () => 'unknown',
    resolveTenantCorrection: async () => null,
    resolveProgramCorrection: async () => null,
    resolveCustomHostCorrection: async () => null,
    dynamicProgramSlug: (pathname) => {
      const segments = pathname.split('/').filter(Boolean);
      if (segments.length !== 2 || segments[0] !== 'programs') return null;
      const slug = segments[1].toLowerCase();
      const coded = new Set(['barber-apprenticeship', 'bookkeeping', 'business', 'catalog', 'cdl-training', 'cna', 'cosmetology-apprenticeship', 'cpr-first-aid', 'electrical', 'enchanted-hearts-cna-fast-track', 'enchanted-hearts-cna-qma-remediation', 'enchanted-hearts-cpr-certification', 'enchanted-hearts-cpr-instructor', 'enchanted-hearts-qma-insulin', 'enchanted-hearts-skills-lab', 'enchanted-hearts-tb-validation', 'esthetician', 'esthetician-apprenticeship', 'financial-literacy', 'forklift', 'healthcare', 'healthcare-training', 'home-health-aide', 'hvac-technician', 'medical-assistant', 'nail-technician-apprenticeship', 'peer-recovery-specialist', 'personal-services', 'plumbing', 'qma', 'selfish-inc', 'skilled-trades', 'technology']);
      return coded.has(slug) ? null : slug;
    },
  },
  '@/lib/supabase/middleware': {
    hasSupabaseAuthCookie: () => { throw new Error('Public routing must not inspect authentication cookies'); },
    createMiddlewareSupabaseClient: () => { throw new Error('Probe must not use authentication'); },
  },
});
test('legacy Marketing login keeps the learner checklist on its owning origin', async () => {
  const response = await middleware(new NextRequest('https://www.elevateforhumanity.org/login?redirect=%2Fonboarding%2Flearner&reason=profile_missing'));
  assert.equal(response.status, 307);
  const destination = new URL(response.headers.get('location'));
  assert.equal(destination.pathname, '/login');
  assert.equal(destination.searchParams.get('redirect'), 'https://www.elevateforhumanity.org/onboarding/learner');
  assert.equal(destination.searchParams.get('reason'), 'profile_missing');
});
for (const [path, target, status] of [
  ['/employer', 'https://www.elevateforhumanity.org/employers', 307],
  // Testing consolidation is permanent; preserve the exact 308 contract.
  ['/testing-center', 'https://www.elevateforhumanity.org/testing', 308],
  ['/learner/dashboard', 'https://lms.elevateforhumanity.org/lms/dashboard', 307],
]) {
  test(`${path} resolves its public entry before portal-prefix dispatch`, async () => {
    const response = await middleware(new NextRequest(`https://www.elevateforhumanity.org${path}?source=bookmark`, {
      headers: { host: 'www.elevateforhumanity.org' },
    }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get('location'), `${target}?source=bookmark`);
  });
}
for (const [path, target] of [
  ['/programs/skilled-trades', '/programs'], ['/programs/technology', '/programs'],
  ['/founder', '/about/elizabeth-greene'], ['/team', '/about/team'],
  ['/about/partners', '/partners'], ['/about/mission', '/about#mission'],
  ...['academic','financial-aid','career','counseling','accessibility','scheduling'].map(topic => ['/student-support/'+topic, '/student-support#'+topic]),
]) {
  test(`${path} redirects permanently before streaming and preserves its query`, async () => {
    const response = await middleware(new NextRequest('https://www.elevateforhumanity.org'+path+'?source=bookmark', { headers: { host: 'www.elevateforhumanity.org' } }));
    const targetUrl = new URL(target, 'https://www.elevateforhumanity.org');
    targetUrl.search = '?source=bookmark';
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), targetUrl.toString());
  });
}
test('bookkeeping information page remains public without reopening enrollment', async () => {
  const response = await middleware(new NextRequest('https://www.elevateforhumanity.org/programs/bookkeeping'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-middleware-next'), '1');
});
for (const path of ['/programs/financial-literacy','/apply/student?program=bookkeeping','/enroll/bookkeeping']) {
  test(`${path} withdraws the offering before auth or tenant lookup`, async () => {
    const response = await middleware(new NextRequest('https://www.elevateforhumanity.org'+path));
    assert.equal(response.status,410);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
  });
}
for (const host of ['169.254.1.1:3000', '10.0.0.2:3000', 'customer.example', 'acme.app.elevateforhumanity.org', 'elevateforhumanity.org']) {
  for (const path of ['/api/ping', '/api/ready', '/api/health']) {
    test(`${host}${path} bypasses tenant and canonical routing`, async () => {
      const response = await middleware(new NextRequest('http://' + host + path, { headers: { host } }));
      assert.equal(response.headers.get('x-middleware-next'), '1');
      assert.equal(response.headers.get('x-middleware-rewrite'), null);
      assert.equal(response.headers.get('location'), null);
    });
  }
}
for (const path of ['/products']) {
  test(`${path} retains customer tenant routing`, async () => {
    const response = await middleware(new NextRequest('https://customer.example' + path, { headers: { host: 'customer.example' } }));
    assert.equal(new URL(response.headers.get('x-middleware-rewrite')).pathname, '/tenant-site' + path);
  });
}
for (const path of ['/api/ping-extra', '/api/health/private']) {
  test(`${path} keeps platform API routing on a customer tenant host`, async () => {
    const response = await middleware(new NextRequest('https://customer.example' + path, { headers: { host: 'customer.example' } }));
    // Platform API routes are host-independent (Jan 1, 2027 demo-door
    // fix, 34f7492271): an /api/ path on a tenant host reaches the
    // platform API namespace instead of the /tenant-site/ page rewrite
    // that silently swallowed real API calls. These near-miss paths are
    // NOT health endpoints either — the bypass above is exact-match
    // only — so they must not carry the bypass's no-store treatment.
    assert.equal(response.headers.get('x-middleware-next'), '1');
    assert.equal(response.headers.get('x-middleware-rewrite'), null);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('Cache-Control'), null);
  });
}

async function withRuntime(service, work) {
 const oldService=process.env.K_SERVICE,oldFlag=process.env.STORE_ONLY_RUNTIME;
 process.env.K_SERVICE=service;process.env.STORE_ONLY_RUNTIME='true';
 try {await work();} finally {
  if(oldService===undefined)delete process.env.K_SERVICE;else process.env.K_SERVICE=oldService;
  if(oldFlag===undefined)delete process.env.STORE_ONLY_RUNTIME;else process.env.STORE_ONLY_RUNTIME=oldFlag;
 }
}
test('Store version stays on the Store service',async()=>withRuntime('elevate-store',async()=>{
 const host='elevate-store-example.run.app';
 const response=await middleware(new NextRequest('https://'+host+'/api/version',{headers:{host}}));
 assert.equal(response.headers.get('x-middleware-next'),'1');
 assert.equal(response.headers.get('location'),null);
}));
test('Store root goes to the storefront',async()=>withRuntime('elevate-store',async()=>{
 const host='elevate-store-example.run.app';
 const response=await middleware(new NextRequest('https://'+host+'/',{headers:{host}}));
 assert.equal(new URL(response.headers.get('location')).pathname,'/store');
}));
test('Marketing root stays Marketing despite a stale Store flag',async()=>withRuntime('elevate-marketing',async()=>{
 const host='www.elevateforhumanity.org';
 const response=await middleware(new NextRequest('https://'+host+'/',{headers:{host}}));
 assert.equal(response.headers.get('x-middleware-next'),'1');assert.equal(response.headers.get('location'),null);
}));

test('Store app subscription checkout reaches its authenticated handler', async () => withRuntime('elevate-store', async () => {
 const host='store.elevateforhumanity.org';
 for (const path of ['/api/apps/upgrade', '/api/apps/course-builder/checkout']) {
  const response=await middleware(new NextRequest('https://'+host+path,{method:'POST',headers:{host}}));
  assert.equal(response.headers.get('x-middleware-next'),'1',path);
  assert.equal(response.headers.get('location'),null);
 }
}));

test('Store does not admit unrelated app APIs through its checkout exception', async () => withRuntime('elevate-store', async () => {
 const host='store.elevateforhumanity.org';
 for (const path of ['/api/apps/admin','/api/apps/upgrade/private','/api/apps/course-builder/checkout/private']) {
  const response=await middleware(new NextRequest('https://'+host+path,{headers:{host}}));
  assert.equal(new URL(response.headers.get('location')).hostname,'www.elevateforhumanity.org');
 }
}));


test('Play-distribution requests preserve exact public health bypasses', async () => {
  for (const path of ['/api/ping', '/api/ready', '/api/health']) {
    const response = await middleware(new NextRequest('http://10.0.0.2:3000' + path, {
      headers: { host: '10.0.0.2:3000', 'x-invicta-distribution': 'google-play' },
    }));
    assert.equal(response.headers.get('x-middleware-next'), '1', path);
    assert.equal(response.headers.get('x-middleware-rewrite'), null);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
});

test('exact Play app, privacy and deletion routes plus the safety API reach their actual handlers', async () => {
  const origin = 'https://www.elevateforhumanity.org';
  const headers = { host: 'www.elevateforhumanity.org', 'x-invicta-distribution': 'google-play' };
  for (const path of ['/apps/invicta/play', '/apps/invicta/play/privacy', '/apps/invicta/play/delete-account', '/manifest-invicta-play.json']) {
    const response = await middleware(new NextRequest(origin + path, { headers }));
    assert.equal(response.headers.get('x-middleware-next'), '1', path);
    assert.equal(response.headers.get('location'), null);
  }
  for (const method of ['GET', 'POST']) {
    const response = await middleware(new NextRequest(origin + '/api/apps/invicta/play', { headers, method }));
    assert.equal(response.headers.get('x-middleware-next'), '1', method);
    assert.equal(response.headers.get('location'), null);
  }
});

test('Play commerce and paid mutations are blocked without changing normal website routing', async () => {
  const origin = 'https://www.elevateforhumanity.org';
  const headers = { host: 'www.elevateforhumanity.org', referer: origin + '/apps/invicta/play/privacy' };
  for (const path of ['/store', '/checkout', '/apps/invicta', '/apps/invicta/studio']) {
    const response = await middleware(new NextRequest(origin + path, { headers }));
    assert.equal(response.status, 307, path);
    assert.equal(response.headers.get('location'), origin + '/apps/invicta/play');
  }
  for (const path of ['/api/apps/upgrade', '/api/store/cart', '/api/apps/invicta/jobs', '/api/apps/invicta/play/private']) {
    const response = await middleware(new NextRequest(origin + path, { headers, method: 'POST' }));
    assert.equal(response.status, 403, path);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal((await response.json()).error, 'Purchases and paid jobs are unavailable in the Android app.');
  }
  // A lookalike filename is not the Play route or a descendant of it.
  for (const referer of [origin + '/apps/invicta/playground', 'https://outside.example/apps/invicta/play']) {
    const response = await middleware(new NextRequest(origin + '/store', {
      headers: { host: 'www.elevateforhumanity.org', referer },
    }));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get('location'), 'https://store.elevateforhumanity.org/store');
  }
});
