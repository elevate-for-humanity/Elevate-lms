import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';
import {workflowLogSourcePaths, rankSourcePaths, rememberSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';

const relative='app/programs/programs-table.tsx';
const admin='apps/admin/'+relative;
const lms='apps/lms/'+relative;
const tree=[admin,lms].map(path=>({type:'blob',path}));
const stamp='2026-12-02T15:53:47.388Z ';
const command=scope=>'> node scripts/run-bounded-build.mjs -- pnpm --filter @elevate/'+scope+' exec node ../../scripts/typecheck-next-app.mjs';
const filler=Array.from({length:20},(_,i)=>'compiler progress '+i);
const exit='##[error]Process completed with exit code 2.';
const esc=String.fromCharCode(27);
const colored=esc+'[96m'+relative+esc+'[0m:'+esc+'[93m126'+esc+'[0m:'+esc+'[93m60'+esc+'[0m - '+esc+'[91merror'+esc+'[0m TS2304: Cannot find name.';
const excerpt=lines=>failedWorkflowLogExcerpt([...lines,...filler,exit].map(x=>stamp+x).join('\n'));

test('workspace-relative colored compiler path survives the bounded excerpt and maps to the exact workspace',()=>{
 const evidence=excerpt([command('admin'),...filler,colored]);
 assert.deepEqual(workflowLogSourcePaths(evidence,tree),[admin]);
 assert.equal(rankSourcePaths(evidence,tree)[0],admin);
 assert.deepEqual(rememberSourcePaths([],workflowLogSourcePaths(evidence,tree)),[admin]);
 assert.deepEqual(workflowLogSourcePaths(evidence,[tree[1]]),[]);
 assert.match(evidence,/error TS2304/);
 assert.ok(evidence.length<=3600);
});

test('workspace scope switches between actual compiler invocations and supports plain diagnostics',()=>{
 const evidence=excerpt([command('admin'),relative+'(126,60): error TS2304: missing',command('lms'),relative+'(12,3): error TS2322: mismatch']);
 assert.deepEqual(workflowLogSourcePaths(evidence,tree),[admin,lms]);
});

test('unknown workspace, subsequent command or step, traversal and noncompiler lines do not acquire a workspace',()=>{
 for(const lines of [[colored],[command('other'),colored],[command('admin'),'##[group]Run pnpm lint',colored],[command('admin'),'> unrelated command',colored],[command('admin'),'app/../programs/programs-table.tsx(1,1): error TS2304: missing'],[command('admin'),relative+': ordinary progress']]){
  assert.deepEqual(workflowLogSourcePaths(excerpt(lines),tree),[]);
 }
});

test('already canonical compiler diagnostics and redaction are preserved',()=>{
 const evidence=excerpt([command('lms'),admin+'(126,60): error TS2304: token=fixture-secret']);
 assert.deepEqual(workflowLogSourcePaths(evidence,tree),[admin]);
 assert.doesNotMatch(evidence,/fixture-secret/);
 assert.match(evidence,/credential=\[redacted\]/);
});

test('shared repository imports reported by the workspace compiler resolve to canonical source',()=>{
 const shared=['lib/enrollment/approve.ts','components/StudentDashboard.tsx'];
 const sharedTree=shared.map(path=>({type:'blob',path}));
 const evidence=excerpt([command('admin'),'../../'+shared[0]+'(12,4): error TS2304: missing',command('lms'),'../../'+shared[1]+':25:2 - error TS2322: mismatch']);
 assert.deepEqual(workflowLogSourcePaths(evidence,sharedTree),shared);
 assert.equal(rankSourcePaths(evidence,sharedTree)[0],shared[0]);
});
test('shared normalization requires known compiler scope and exact two-level prefix',()=>{
 const shared='lib/enrollment/approve.ts';
 const sharedTree=[{type:'blob',path:shared}];
 for(const lines of [['../../'+shared+'(1,1): error TS2304: missing'],[command('other'),'../../'+shared+'(1,1): error TS2304: missing'],[command('admin'),'../../../'+shared+'(1,1): error TS2304: missing'],[command('admin'),'../../lib/../'+shared+'(1,1): error TS2304: missing'],[command('admin'),'##[group]Run unrelated','../../'+shared+'(1,1): error TS2304: missing']]){
  assert.deepEqual(workflowLogSourcePaths(excerpt(lines),sharedTree),[]);
 }
});

test('shared Remotion composition compiler diagnostics resolve to the canonical repository source',()=>{
 const source='remotion-src/compositions/ElevateLesson.tsx';
 const inventory=[{type:'blob',path:source},{type:'blob',path:'apps/admin/'+source}];
 const evidence=excerpt([command('admin'),'../../'+source+'(42,7): error TS2322: fixture']);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory),[source]);
 assert.equal(rankSourcePaths(evidence,inventory)[0],source);
 assert.deepEqual(rememberSourcePaths([],workflowLogSourcePaths(evidence,inventory)),[source]);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory.slice(1)),[]);
});
test('Remotion diagnostic normalization retains workspace and traversal boundaries',()=>{
 const source='remotion-src/compositions/ElevateLesson.tsx';
 const inventory=[{type:'blob',path:source}];
 for(const lines of [['../../'+source+'(1,1): error TS2322: fixture'],[command('other'),'../../'+source+'(1,1): error TS2322: fixture'],[command('admin'),'../../../'+source+'(1,1): error TS2322: fixture'],[command('admin'),'../../remotion-src/../'+source+'(1,1): error TS2322: fixture'],[command('admin'),'##[group]Run unrelated','../../'+source+'(1,1): error TS2322: fixture']]){
  assert.deepEqual(workflowLogSourcePaths(excerpt(lines),inventory),[]);
 }
});
test('validation mode preserves package-relative compiler evidence with both pnpm command prefixes',()=>{
 for(const prefix of ['>','$']) {
  const invocation=command('admin').replace('> ',prefix+' ').replace('run-bounded-build.mjs --','run-bounded-build.mjs --validation --');
  assert.deepEqual(workflowLogSourcePaths(excerpt([invocation,colored]),tree),[admin]);
 }
});

test('workspace root middleware diagnostics map only to the active app',()=>{
 const paths=['apps/admin/middleware.ts','apps/lms/middleware.ts','lib/middleware.ts'];
 const inventory=paths.map(path=>({type:'blob',path}));
 const evidence=excerpt([command('admin'),...filler,'middleware.ts(12,4): error TS2304: missing',command('lms'),'./middleware.ts:25:2 - error TS2322: mismatch']);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory),paths.slice(0,2));
 assert.deepEqual(rankSourcePaths(evidence,inventory).slice(0,2).sort(),paths.slice(0,2).sort());
 assert.deepEqual(workflowLogSourcePaths(evidence,[inventory[2]]),[]);
});
test('workspace root instrumentation diagnostic survives cleanup and redaction',()=>{
 const source='apps/admin/instrumentation.ts';
 const inventory=[{type:'blob',path:source}];
 const evidence=excerpt([command('admin'),...filler,'instrumentation.ts:9:2 - error TS2322: token=fixture-secret']);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory),[source]);
 assert.deepEqual(rememberSourcePaths([],workflowLogSourcePaths(evidence,inventory)),[source]);
 assert.doesNotMatch(evidence,/fixture-secret/);
 assert.ok(evidence.length<=3600);
});
test('root entrypoint normalization does not infer unknown workspace, generated or traversing files',()=>{
 const inventory=['apps/admin/middleware.ts','apps/admin/instrumentation.ts','apps/admin/next-env.d.ts','apps/admin/.next/types/validator.ts','apps/admin/unrelated.ts'].map(path=>({type:'blob',path}));
 for(const lines of [['middleware.ts(1,1): error TS2304: missing'],[command('other'),'middleware.ts(1,1): error TS2304: missing'],[command('admin'),'##[group]Run unrelated','middleware.ts(1,1): error TS2304: missing'],[command('admin'),'../middleware.ts(1,1): error TS2304: missing'],[command('admin'),'.next/types/validator.ts(1,1): error TS2304: missing'],[command('admin'),'next-env.d.ts(1,1): error TS2304: missing'],[command('admin'),'unrelated.ts(1,1): error TS2304: missing']]){
  assert.deepEqual(workflowLogSourcePaths(excerpt(lines),inventory),[]);
 }
});

test('dollar-prefixed unrelated commands clear stale compiler workspace attribution',()=>{
 for(const scope of ['admin','lms','marketing']){
  const evidence=excerpt([command(scope),'$ pnpm --filter @elevate/other exec tsc',colored]);
  assert.deepEqual(workflowLogSourcePaths(evidence,tree),[]);
  assert.match(evidence,/error TS2304/);
 }
});
test('a recognized compiler command reestablishes scope after a dollar-prefixed command',()=>{
 const evidence=excerpt([command('admin'),'$ unrelated command',colored,command('lms').replace('> ','$ '),relative+'(12,3): error TS2322: mismatch']);
 assert.deepEqual(workflowLogSourcePaths(evidence,tree),[lms]);
 assert.equal(rankSourcePaths(evidence,tree)[0],lms);
});

test('workspace-local compiler diagnostics never point to a same-named repository-root file',()=>{
 const paths=['lib/auth.ts','apps/admin/lib/auth.ts','apps/marketing/lib/platform-access-registry.ts','remotion-src/index.ts','apps/admin/remotion-src/index.ts'];
 const inventory=paths.map(path=>({type:'blob',path}));
 const evidence=excerpt([command('admin'),'lib/auth.ts(12,4): error TS2304: missing','./remotion-src/index.ts:25:2 - error TS2322: mismatch',command('marketing'),'lib/platform-access-registry.ts(3,4): error TS2304: missing']);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory),[paths[1],paths[4],paths[2]]);
 assert.deepEqual(workflowLogSourcePaths(evidence,[inventory[0],inventory[3]]),[]);
 assert.ok(rankSourcePaths(evidence,inventory).slice(0,3).includes(paths[1]));
});

test('compiler diagnostics cover existing workspace entrypoints, pages and declarations',()=>{
 const paths=['apps/admin/instrumentation-node.ts','apps/marketing/instrumentation-client.ts','apps/marketing/pages/_error.tsx','apps/lms/types/supabase-global.d.ts'];
 const inventory=paths.map(path=>({type:'blob',path}));
 const evidence=excerpt([command('admin'),'instrumentation-node.ts(1,1): error TS2304: missing',command('marketing'),'instrumentation-client.ts(2,1): error TS2304: missing','pages/_error.tsx(3,1): error TS2304: missing',command('lms'),'types/supabase-global.d.ts(4,1): error TS2304: missing']);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory),paths);
});

test('workspace-local normalization preserves shared imports and rejects traversal and unknown scope',()=>{
 const paths=['lib/auth.ts','apps/admin/lib/auth.ts','apps/admin/components/security/guard.ts'];
 const inventory=paths.map(path=>({type:'blob',path}));
 assert.deepEqual(workflowLogSourcePaths(excerpt([command('admin'),'../../lib/auth.ts(1,1): error TS2304: missing','components/security/guard.ts(2,1): error TS2304: missing']),inventory),[paths[0],paths[2]]);
 for(const lines of [[command('other'),'lib/auth.ts(1,1): error TS2304: missing'],[command('admin'),'lib/../lib/auth.ts(1,1): error TS2304: missing'],[command('admin'),'$ other command','lib/auth.ts(1,1): error TS2304: missing']]){
  assert.deepEqual(workflowLogSourcePaths(excerpt(lines),inventory.slice(1)),[]);
 }
});
