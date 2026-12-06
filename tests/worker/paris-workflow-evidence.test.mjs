import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {checkInspectionBudget} from '../../lib/devstudio/paris-inspection-budget.mjs';

test('failed workflow evidence preserves the actual failing assertion and hides credentials',()=>{
 const log=[
  'step setup',
  'Authorization: Bearer very-sensitive-token',
  'token=secret-value',
  'assertion failed: expected natural voice service',
  '##[error]Process completed with exit code 1.',
  'unrelated cleanup',
 ].join('\n');
 const excerpt=failedWorkflowLogExcerpt(log);
 assert.match(excerpt,/assertion failed: expected natural voice service/);
 assert.match(excerpt,/Process completed with exit code 1/);
 assert.doesNotMatch(excerpt,/very-sensitive-token|secret-value/);
});
test('workflow log evidence is bounded',()=>{
 const excerpt=failedWorkflowLogExcerpt('line\n'.repeat(10000)+'##[error] test failed',1200);
 assert.ok(excerpt.length<=1200);
 assert.match(excerpt,/test failed/);
});
test('repeated workflow job-log inspections are bounded per exact run and job',()=>{
 const action={type:'workflow_log',runId:123,jobId:456};
 const first=checkInspectionBudget([],action);
 assert.equal(first.decision,'inspect');
 assert.equal(checkInspectionBudget([first.key],action).decision,'redirect');
 assert.equal(checkInspectionBudget([first.key,first.key],action).decision,'stop');
 assert.equal(checkInspectionBudget([first.key],{...action,jobId:457}).decision,'inspect');
});

test('workflow log execution requires failed job on exact main and retains only read authority',async()=>{
 const {readFileSync}=await import('node:fs');
 const source=readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts',import.meta.url),'utf8');
 assert.match(source,/run\.head_branch!=='main'/);
 assert.match(source,/run\.head_sha!==baseSha/);
 assert.match(source,/run\.conclusion!=='failure'/);
 assert.match(source,/item\.run_id===action\.runId/);
 assert.match(source,/item\.conclusion==='failure'/);
 assert.match(source,/failedWorkflowLogExcerpt\(body\)/);
});

import * as discovery from '../../lib/devstudio/paris-source-discovery.mjs';

test('a failed release script retains its entrypoint when the only diagnostic is a bare code', () => {
 const script = 'scripts/gcp/plan-approved-course-release.mjs';
 const earlier = 'scripts/gcp/plan-approved-studio-release.mjs';
 const tree = [script, earlier].map(path => ({type: 'blob', path}));
 const step = (path, extra = []) => [
  '##[group]Run node ' + path, 'node ' + path, ...extra, 'shell: /usr/bin/bash -e {0}',
  'env:', '  UNRELATED: masked', '##[endgroup]',
 ];
 const failure = ['COURSE_REGISTRY_IMAGE_MANIFEST_AUDIT_LIMIT', '##[error]Process completed with exit code 1.'];
 const evidence = lines => failedWorkflowLogExcerpt(lines.map(line => '2026-12-05T18:16:39.9419537Z ' + line).join('\n'));
 const excerpt = evidence([...step(earlier), 'success', ...step(script), ...failure]);
 assert.match(excerpt, /COURSE_REGISTRY_IMAGE_MANIFEST_AUDIT_LIMIT/);
 assert.deepEqual(discovery.workflowLogSourcePaths(excerpt, tree), [script]);
 assert.deepEqual(discovery.workflowLogSourcePaths(excerpt, []), []);
 const grouped = evidence([...step(script), '##[group]Validating manifest', 'diagnostic output', '##[endgroup]', ...failure]);
 assert.match(grouped, /COURSE_REGISTRY_IMAGE_MANIFEST_AUDIT_LIMIT \(entrypoint scripts\/gcp\/plan-approved-course-release\.mjs\)/);
 assert.deepEqual(discovery.workflowLogSourcePaths(grouped, tree), [script]);
 const distractors = Array.from({length: 16}, (_, i) => ({type: 'blob', path: 'lib/course/image-manifest-' + i + '.ts'}));
 assert.equal(discovery.rankSourcePaths(excerpt, [...distractors, ...tree])[0], script);
 const failingSuite = 'tests/unit/course.test.ts';
 const mixed = evidence(['FAIL ' + failingSuite, ...step(script), ...failure]);
 assert.deepEqual(discovery.workflowLogSourcePaths(mixed, [...tree, {type: 'blob', path: failingSuite}]), [failingSuite, script]);
 for (const lines of [
  [...step(script, ['node other.mjs']), ...failure],
  [...step(script), '##[group]Run another action', '##[endgroup]', ...failure],
  [...step(script), 'Post job cleanup.', ...failure],
  [...step(script), 'COURSE_REGISTRY_IMAGE_MANIFEST_AUDIT_LIMIT', 'other output', failure[1]],
  [...step(script), 'success'],
 ]) {
  // Pad the normal fallback so incidental paths from the preamble are outside its window.
  const excerpt = evidence([...lines, ...Array(14).fill('cleanup')]);
  assert.deepEqual(discovery.workflowLogSourcePaths(excerpt, tree), []);
 }
});

const route='apps/lms/app/(learner)/courses/[courseId]/page.tsx';
const protectedTest='scripts/qa/portal-acceptance-concurrency.test.mjs';
const unrelated='lib/notifications/email.ts';
const tree=[route,protectedTest,unrelated].map(path=>({type:'blob',path}));
const logs=[
  "location: '/home/runner/work/Elevate-lms/Elevate-lms/scripts/qa/portal-acceptance-concurrency.test.mjs:146:1'",
  'at file:///home/runner/work/Elevate-lms/Elevate-lms/'+route+':42:7',
].join('\n');

test('exact runner paths retain Next route groups and dynamic segments',()=>{
  assert.equal(discovery.rankSourcePaths(route+':42:7',tree)[0],route);
  assert.deepEqual(discovery.rememberSourcePaths([], [route]),[route]);
});

test('workflow logs select only exact authenticated filenames, not generic notification files',()=>{
  assert.deepEqual(discovery.workflowLogSourcePaths(logs,tree),[protectedTest,route]);
  // The caller must filter its tree through the unchanged authorization guard.
  assert.deepEqual(discovery.workflowLogSourcePaths(logs,tree.filter(e=>e.path!==protectedTest)),[route]);
  assert.deepEqual(discovery.workflowLogSourcePaths(logs,[]),[]);
  assert.deepEqual(discovery.workflowLogSourcePaths(logs,tree.filter(e=>e.path===unrelated)),[]);
});

test('reject fabricated, traversal, unrelated absolute paths, and directories',()=>{
  const text=['/tmp/'+route, '../'+route, 'other/'+route, 'lib/.env', 'apps/lms/app/missing.ts', 'apps/lms/app'].join('\n');
  assert.deepEqual(discovery.workflowLogSourcePaths(text,[...tree,{type:'blob',path:'lib/.env'},{type:'tree',path:'apps/lms/app'}]),[]);
});

test('Windows runner paths and repeated references map to one exact blob',()=>{
  const win='D:\\a\\Elevate-lms\\Elevate-lms\\'+route.replaceAll('/','\\')+':12:1';
  assert.deepEqual(discovery.workflowLogSourcePaths(win+'\n'+route,tree),[route]);
});
