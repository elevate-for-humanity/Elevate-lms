// @vitest-environment node
import { expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
const source = readFileSync('.github/workflows/paris-code-repair.yml', 'utf8');
const tick = source.split('      - name: Tick PARIS and dispatch the claimed repair with workflow-owned identity')[1]
  ?.split('      - name: Report blocked recovery')[0];
const python = tick?.match(/python3 - <<'PYCODE'\r?\n([\s\S]*?)^          PYCODE\s*$/m)?.[1]
  .split('\n')
  .map((line) => line.slice(10))
  .join('\n');
const finish = python?.indexOf("\nendpoint=origin+'/api/cron/paris-code-repair'") ?? -1;
if (!python || finish < 0) throw new Error('PARIS monitor Python compatibility boundary not found');
const guard = python.slice(0, finish);
function check(fixture: unknown) {
  const program =
    `import os,json,re,urllib.request,urllib.error,io,sys
f=json.load(sys.stdin)
os.environ.update({'GITHUB_SHA':'a'*40,'GITHUB_REPOSITORY':'elevate-for-humanity/Elevate-lms','GH_TOKEN':'fixture','PARIS_ADMIN_ORIGIN':'https://admin.example','PARIS_HEALTH_TIMEOUT_SECONDS':'10','PARIS_GITHUB_TIMEOUT_SECONDS':'10'})
os.environ.pop('GITHUB_OUTPUT',None)
def response(req,timeout):
 url=req.full_url
 sha=f['health'].get('commit')
 def missing():
  raise urllib.error.HTTPError(url,404,'Not Found',{},None)
 if url.endswith('/api/ready'): data=f['health']
 elif url.endswith('/git/ref/tags/efh-approved-release-claim-'+sha):
  if 'ref' not in f: missing()
  data=f['ref']
 elif '/git/tags/' in url: data=f['tag']
 elif url.endswith('/contents/scripts/gcp/claim-approved-release.mjs?ref='+sha):
  if 'source' not in f: missing()
  data=f['source']
 elif url.endswith('/actions/runs?head_sha='+sha+'&event=workflow_dispatch&per_page=100'):
  data={'workflow_runs':f['releases'],'total_count':len(f['releases'])}
 elif '/jobs?' in url: data=f['jobs']
 elif '/actions/runs/' in url: data=f['runs_by_id'][url.rsplit('/',1)[1]]
 elif '/compare/' in url: data=f['comparison']
 else: raise AssertionError('Unexpected request: '+url)
 return io.StringIO(json.dumps(data))
urllib.request.urlopen=response
` +
    guard +
    "\nprint('COMPATIBLE')\n";
  return execFileSync('python3', ['-c', program], {
    input: JSON.stringify(fixture),
    encoding: 'utf8',
  });
}
it('accepts the exact healthy runtime and a later workflow changing only browser/UI/docs', () => {
  expect(
    check({ health: { ready: true, agenticExecutorReady: true, commit: 'a'.repeat(40) } }),
  ).toContain('COMPATIBLE');
  expect(
    check({
      health: { ready: true, agenticExecutorReady: true, commit: 'b'.repeat(40) },
      comparison: {
        status: 'ahead',
        files: [
          { filename: 'services/studio-browser/cdp-snapshot.mjs' },
          { filename: 'docs/audit.md' },
        ],
      },
    }),
  ).toContain('COMPATIBLE');
});
// Owner directive (Dec 25, 2026): the source-compatibility fence is
// OFF. The monitor's guard is health-only — a ready runtime with
// executor readiness and a valid commit identity is enough to tick;
// the deployed source is never compared against this run's source.
// The tests below pin that contract: comparison evidence, release
// markers and job inventories are not consulted, and only an
// unhealthy runtime stands the monitor down.
function expectStandDown(fixture: unknown) {
  try {
    check(fixture);
  } catch (error: any) {
    expect(String(error?.stderr ?? '')).toContain('PARIS_ADMIN_NOT_READY');
    return;
  }
  throw new Error('expected the monitor guard to stand down');
}
it('does not defer for divergent, renamed server code or incomplete comparison evidence (fence off)', () => {
  const health = { ready: true, agenticExecutorReady: true, commit: 'b'.repeat(40) };
  for (const comparison of [
    { status: 'diverged', files: [] },
    { status: 'ahead', files: [{ filename: 'lib/ai/runtime/code-repair.ts' }] },
    {
      status: 'ahead',
      files: [{ filename: 'docs/moved.txt', previous_filename: 'lib/auth/guard.ts' }],
    },
    { status: 'ahead', files: Array.from({ length: 300 }, () => ({ filename: 'docs/audit.md' })) },
    { status: 'ahead' },
  ])
    expect(check({ health, comparison })).toContain('COMPATIBLE');
});
it('stands down when the Admin is unhealthy', () => {
  expectStandDown({ health: { ready: false, agenticExecutorReady: true, commit: 'a'.repeat(40) } });
});

it('accepts a healthy newer runtime without release evidence (fence off)', () => {
  const health = { ready: true, agenticExecutorReady: true, commit: 'b'.repeat(40) };
  const release = { id:55,head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},head_sha: health.commit, head_branch: 'main',
    path: '.github/workflows/deploy-admin.yml', event: 'workflow_dispatch',
    status: 'completed', conclusion: 'success' };
  const fixture = { health, comparison: { status: 'behind', files: [] },jobs:{total_count:1,jobs:[{id:99,name:'Deploy and verify Admin on Google',status:'completed',conclusion:'success'}]} };
  expect(check({ ...fixture, releases: [release] })).toContain('COMPATIBLE');
  for (const changed of [
    { head_sha: 'c'.repeat(40) }, { head_branch: 'work' },
    { path: '.github/workflows/deploy-lms.yml' }, { event: 'push' },
    { status: 'queued' }, { conclusion: 'failure' },
  ]) expect(check({ ...fixture, releases: [{ ...release, ...changed }] }))
    .toContain('COMPATIBLE');
  expect(check({ ...fixture, releases: [] })).toContain('COMPATIBLE');
  expect(check({ ...fixture, releases: [release], source: { type: 'file' } })).toContain(
    'COMPATIBLE',
  );
});

it('never starves repairs behind routing or runtime file comparisons (fence off)', () => {
  const health = { ready: true, agenticExecutorReady: true, commit: 'b'.repeat(40) };
  expect(
    check({
      health,
      comparison: {
        status: 'ahead',
        files: [
          { filename: 'lib/navigation/student-support.ts' },
          { filename: 'lib/routing/public-entry-aliases.mjs' },
          { filename: 'apps/marketing/middleware.ts' },
        ],
      },
    }),
  ).toContain('COMPATIBLE');
  for (const filename of [
    'lib/routing/portal-map.ts',
    'lib/auth/portal-access.ts',
    'lib/devstudio/paris-code-engineer.ts',
    'lib/ai/ai-service.ts',
    'apps/admin/app/api/cron/paris-code-repair/route.ts',
    'packages/repair/index.ts',
  ]) {
    expect(check({ health, comparison: { status: 'ahead', files: [{ filename }] } })).toContain(
      'COMPATIBLE',
    );
    expect(
      check({
        health,
        comparison: {
          status: 'ahead',
          files: [{ filename: 'lib/navigation/student-support.ts', previous_filename: filename }],
        },
      }),
    ).toContain('COMPATIBLE');
  }
});

it('keeps compatibility exceptions outside Admin, LMS and repair-runtime dependencies', () => {
  const publicOnly = [
    'lib/navigation/student-support.ts',
    'lib/routing/public-entry-aliases.mjs',
  ].map((path) => resolve(path));
  const violations: string[] = [];
  for (const root of [
    'lib',
    'apps/admin',
    'apps/lms',
    'components',
    'packages',
    'workers',
    'remotion-src',
  ]) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { recursive: true })) {
      const file = join(root, String(entry));
      if (
        !/\.(?:[cm]?[jt]sx?)$/.test(file) ||
        /(?:node_modules|\.next|\.test\.|\.spec\.)/.test(file)
      )
        continue;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/(?:from\s*|import\s*\()\s*['"]([^'"]+)['"]/g)) {
        const specifier = match[1];
        const target = specifier.startsWith('@/')
          ? resolve(specifier.slice(2))
          : specifier.startsWith('.')
            ? resolve(dirname(file), specifier)
            : null;
        if (
          target &&
          publicOnly.some((path) => [target, target + '.ts', target + '.mjs'].includes(path)) &&
          resolve(file) !== resolve('lib/navigation/student-support.ts')
        )
          violations.push(file);
      }
    }
  }
  expect(violations).toEqual([]);
});

it('requires executor readiness even when configuration and source identity are valid', () => {
  for (const health of [
    { ready: true, agenticExecutorReady: false, commit: 'a'.repeat(40) },
    { ready: true, commit: 'a'.repeat(40) },
    { healthy: true, commit: 'a'.repeat(40) },
    { ready: true, agenticExecutorReady: true, commit: 'invalid' },
  ])
    expectStandDown({ health });
});


it('accepts a healthy runtime without consulting release markers or Admin job inventories (fence off)',()=>{
 const sha='b'.repeat(40),object='c'.repeat(40),name='efh-approved-release-claim-'+sha;
 const run={id:55,path:'.github/workflows/release-approved-google-web.yml',event:'workflow_dispatch',head_branch:'main',
  head_sha:sha,status:'completed',conclusion:'success',head_repository:{full_name:'elevate-for-humanity/Elevate-lms'}};
 const jobs=['ownership','Build and upload Admin image','Deploy and verify Admin on Google','acceptance / Full portal authenticated persistence and responsive design','employer-acceptance / Full portal authenticated persistence and responsive design','voicemail-acceptance / verify'].map((name,index)=>({id:300+index,name:'admin / '+name,status:'completed',conclusion:'success'}));
 const fixture={health:{ready:true,agenticExecutorReady:true,commit:sha},comparison:{status:'behind',files:[]},
  runs_by_id:{55:run},
  ref:{ref:'refs/tags/'+name,object:{sha:object,type:'tag'}},
  tag:{tag:name,sha:object,message:'elevate-approved-release:v1:55',object:{sha,type:'commit'}},jobs:{jobs,total_count:jobs.length}};
 expect(check(fixture)).toContain('COMPATIBLE');
 expect(check({...fixture,runs_by_id:{55:{...run,id:56}}})).toContain('COMPATIBLE');
 expect(check({...fixture,jobs:{jobs:jobs.slice(0,-1),total_count:jobs.length-1}})).toContain('COMPATIBLE');
});
