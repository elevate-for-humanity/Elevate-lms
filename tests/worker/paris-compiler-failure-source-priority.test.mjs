import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowLogSourcePaths, rankSourcePaths} from '../../lib/devstudio/paris-source-discovery.mjs';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const passing = Array.from({length:12}, (_, i)=>'tests/unit/pass-'+i+'.test.ts');
const admin = 'apps/admin/app/(ops)/programs/[id]/page.tsx';
const shared = 'lib/devstudio/repair.ts';
const stamp = '2026-12-03T22:00:00.000Z ';
const inventory = [...passing,admin,shared].map(path=>({type:'blob',path}));

test('explicit compiler diagnostics survive the twelve-path cap in log order',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),
    stamp+'##[error]/home/runner/work/Elevate-lms/Elevate-lms/'+admin+'(12,7): error TS2322: mismatch',
    stamp+shared+':42:3 - error TS2304: missing'].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,inventory).slice(0,2),[admin,shared]);
  assert.equal(workflowLogSourcePaths(log,inventory).length,12);
});

test('workspace-scoped compiler failure outranks earlier context in the bounded excerpt',()=>{
  const log = [
    '> node scripts/run-bounded-build.mjs -- pnpm --filter @elevate/admin exec node ../../scripts/typecheck-next-app.mjs',
    'previous paths '+passing.slice(0,6).join(' '),
    'previous paths '+passing.slice(6).join(' '),
    'app/(ops)/programs/[id]/page.tsx(12,7): error TS2322: mismatch',
    '##[error]Process completed with exit code 2.'
  ].map(line=>stamp+line).join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.equal(workflowLogSourcePaths(excerpt,inventory)[0],admin);
  assert.equal(workflowLogSourcePaths(excerpt,inventory).length,12);
});

test('compiler priority does not authorize absent blobs, traversal, or unrelated absolute paths',()=>{
  const log = [
    'PASS '+passing[0],
    '/tmp/'+admin+'(12,7): error TS2322: mismatch',
    '../'+admin+'(12,7): error TS2322: mismatch',
    'lib/missing.ts(1,1): error TS2304: missing',
    'sample output '+shared+'(1,1): error TS2304: example'
  ].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,inventory),[passing[0],shared]);
  assert.deepEqual(workflowLogSourcePaths(log,[]),[]);
});

const lintSource = 'apps/lms/app/api/program-holder/acknowledgements/route.ts';
const lintInventory = [...inventory,{type:'blob',path:lintSource}];
const lintHeader = '2026-12-04T01:58:11.0060553Z /home/runner/work/Elevate-lms/Elevate-lms/'+lintSource;
const lintError = '2026-12-04T01:58:11.0082210Z ##[error]  17:57  error  Unexpected control character(s) in regular expression: \\x00, \\x1f  no-control-regex';

test('ESLint file block from required CI survives the twelve-path cap',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),lintHeader,lintError].join('\n');
  assert.equal(workflowLogSourcePaths(log,lintInventory)[0],lintSource);
  assert.equal(workflowLogSourcePaths(log,lintInventory).length,12);
});

test('bounded ESLint workflow evidence keeps the failing file ahead of incidental paths',()=>{
  const log = [stamp+'previous paths '+passing.join(' '),lintHeader,lintError,
    stamp+'✖ 1 problem (1 error, 0 warnings)',stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.equal(workflowLogSourcePaths(excerpt,lintInventory)[0],lintSource);
});

test('ESLint errors following warnings retain their file block; warning-only blocks do not',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),stamp+admin,
    stamp+'  1:1  warning  unused variable  no-unused-vars',stamp+lintSource,
    stamp+'  1:1  warning  unused variable  no-unused-vars',lintError].join('\n');
  assert.equal(workflowLogSourcePaths(log,lintInventory)[0],lintSource);
  assert.ok(!workflowLogSourcePaths(log,lintInventory).includes(admin));
});

test('ESLint priority cannot cross block boundaries or authorize unrelated paths',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),stamp+lintSource,stamp+'',lintError,
    stamp+'/tmp/'+admin,lintError,stamp+'../'+shared,lintError,
    stamp+'lib/absent.ts',lintError].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,lintInventory),passing);
  assert.deepEqual(workflowLogSourcePaths(lintHeader+'\n'+lintError,[]),[]);
});


test('raw Actions error file annotation survives the twelve-path cap',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),
    stamp+'::error title=Compiler failure,file='+admin+',line=12,col=7::Compilation failed'].join('\n');
  assert.equal(workflowLogSourcePaths(log,inventory)[0],admin);
  assert.equal(workflowLogSourcePaths(log,inventory).length,12);
});

test('bounded workflow evidence prioritizes an absolute Actions error annotation file',()=>{
  const log = [stamp+'previous paths '+passing.join(' '),
    stamp+'::error line=12,file=/home/runner/work/Elevate-lms/Elevate-lms/'+admin+'::Compilation failed',
    stamp+'##[error]Process completed with exit code 1.'].join('\n');
  assert.equal(workflowLogSourcePaths(failedWorkflowLogExcerpt(log),inventory)[0],admin);
});

test('only complete, unique error file properties receive priority',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),
    '::warning file='+admin+'::Warning',
    '::error title=No file::file='+admin,
    '::error file=/tmp/'+admin+'::Foreign root',
    '::error file=../'+admin+'::Traversal',
    '::error file=prefix('+admin+')::Not an exact filename',
    '::error file='+admin+',file='+shared+'::Ambiguous file',
    '::error file=lib/missing.ts::Absent blob'].join('\n');
  assert.deepEqual(workflowLogSourcePaths(log,inventory),passing);
  assert.deepEqual(workflowLogSourcePaths('::error file='+admin+'::Error',[]),[]);
});

test('search ranking retains explicit failure precedence over twelve shorter passing files',()=>{
  const log = [...passing.map(path=>stamp+'PASS '+path),
    stamp+'::error file='+admin+',line=12::Compilation failed',
    stamp+shared+':42:3 - error TS2304: missing'].join('\n');
  assert.deepEqual(rankSourcePaths(log,inventory).slice(0,2),[admin,shared]);
  assert.equal(rankSourcePaths(log,inventory).length,12);
});

test('bounded workflow evidence retains failure ordering in follow-up source searches',()=>{
  const log = [stamp+'previous paths '+passing.join(' '),
    stamp+'::error file='+admin+',line=12::Compilation failed',
    stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const evidence = failedWorkflowLogExcerpt(log);
  assert.equal(rankSourcePaths(evidence,inventory,'preserve billing')[0],admin);
  assert.ok(!rankSourcePaths(evidence,inventory.filter(entry=>entry.path!==admin)).includes(admin));
});


test('bounded ESLint evidence retains the exact file header across a long warning block',()=>{
  const log = [stamp+'previous paths '+passing.join(' '),
    stamp+'##[error]Earlier failure summary',
    ...Array.from({length:5},()=>stamp+'unrelated earlier output'),
    lintHeader,
    ...Array.from({length:8},(_,i)=>stamp+'  '+(i+1)+':1  warning  unused variable  no-unused-vars'),
    lintError,stamp+'✖ 9 problems (1 error, 8 warnings)',
    stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.ok(excerpt.includes(lintHeader));
  assert.equal(workflowLogSourcePaths(excerpt,lintInventory)[0],lintSource);
  assert.equal(rankSourcePaths(excerpt,lintInventory)[0],lintSource);
  assert.ok(excerpt.length<=3600);
});

test('unannotated ESLint errors also anchor their exact file block in a bounded excerpt',()=>{
  const log = [stamp+'previous paths '+passing.join(' '),
    stamp+'##[error]Earlier failure summary',
    ...Array.from({length:5},()=>stamp+'unrelated earlier output'),
    lintHeader,
    ...Array.from({length:8},(_,i)=>stamp+'  '+(i+1)+':1  warning  unused variable  no-unused-vars'),
    stamp+'  17:57  error  Unexpected control character  no-control-regex',
    ...Array.from({length:6},()=>stamp+'unrelated cleanup output'),
    stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.ok(excerpt.includes(lintHeader));
  assert.equal(workflowLogSourcePaths(excerpt,lintInventory)[0],lintSource);
  assert.equal(rankSourcePaths(excerpt,lintInventory)[0],lintSource);
  assert.ok(excerpt.length<=3600);
});

test('long warning-only, interrupted, and foreign ESLint blocks do not gain failure priority',()=>{
  const warnings = Array.from({length:8},(_,i)=>stamp+'  '+(i+1)+':1  warning  unused variable  no-unused-vars');
  const log = [stamp+'previous paths '+passing.join(' '),stamp+'##[error]Earlier failure summary',
    ...Array.from({length:5},()=>stamp+'unrelated earlier output'),
    stamp+admin,...warnings,stamp+'',lintHeader,...warnings,stamp+'unrelated output',lintError,
    stamp+'/tmp/'+shared,...warnings,lintError,stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt = failedWorkflowLogExcerpt(log);
  assert.deepEqual(workflowLogSourcePaths(excerpt,lintInventory),passing);
});


test('many distinct ESLint failures cannot displace an earlier compiler diagnostic',()=>{
  const lintFiles=Array.from({length:9},(_,i)=>'lib/lint-'+i+'.ts');
  const tree=[...lintInventory,...lintFiles.map(path=>({type:'blob',path}))];
  const log=[stamp+'##[error]Earlier build summary',
    ...Array.from({length:5},()=>stamp+'build context'),
    stamp+admin+'(12,7): error TS2322: mismatch',
    ...Array.from({length:5},()=>stamp+'build cleanup'),
    ...lintFiles.flatMap(path=>[stamp+path,stamp+'  1:1  error  invalid  no-undef',stamp+'']),
    stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt=failedWorkflowLogExcerpt(log);
  const discovered=workflowLogSourcePaths(excerpt,tree);
  assert.equal(discovered[0],admin);
  assert.ok(discovered.some(path=>lintFiles.includes(path)));
  assert.equal(rankSourcePaths(excerpt,tree)[0],admin);
  assert.ok(excerpt.length<=3600);
});

test('repeated annotated lint rows cannot displace an earlier test failure',()=>{
  const log=[stamp+'##[error]Earlier build summary',
    ...Array.from({length:5},()=>stamp+'build context'),
    stamp+'FAIL '+shared,
    ...Array.from({length:9},()=>stamp+'build cleanup'),
    lintHeader,
    ...Array.from({length:10},(_,i)=>stamp+'##[error] '+(i+1)+':1  error  invalid  no-undef'),
    stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt=failedWorkflowLogExcerpt(log);
  assert.deepEqual(workflowLogSourcePaths(excerpt,lintInventory).slice(0,2),[shared,lintSource]);
  assert.deepEqual(rankSourcePaths(excerpt,lintInventory).slice(0,2),[shared,lintSource]);
  assert.ok(excerpt.length<=3600);
});

test('Windows lint headers retain exact source priority after long warning blocks',()=>{
  const windowsHeader=stamp+'D:\\a\\Elevate-lms\\Elevate-lms\\'+lintSource.replace(/\//g,'\\');
  const log=[stamp+'previous paths '+passing.join(' '),stamp+'##[error]Earlier summary',
    ...Array.from({length:5},()=>stamp+'unrelated output'),windowsHeader,
    ...Array.from({length:8},(_,i)=>stamp+' '+(i+1)+':1 warning unused no-unused-vars'),
    lintError,stamp+'##[error]Process completed with exit code 1.'].join('\n');
  const excerpt=failedWorkflowLogExcerpt(log);
  assert.ok(excerpt.includes(windowsHeader));
  assert.equal(workflowLogSourcePaths(excerpt,lintInventory)[0],lintSource);
  assert.equal(rankSourcePaths(excerpt,lintInventory)[0],lintSource);
});

test('distinct Vitest failed suites survive repeated summary annotations and earlier incidental paths',()=>{
 const files=['tests/unit/host-shop-content-agreement.test.tsx','tests/unit/program-holder-full-forms-acknowledgements.test.ts','tests/unit/program-holder-full-forms-signature.test.ts'];
 const inventory=[...passing,...files].map(path=>({type:'blob',path}));
 // Diagnostic sequence observed in CI job 144897127916: repeated suite
 // failures, then five generic runner error annotations.
 const log=[stamp+'previous paths '+passing.join(' '),stamp+'Error: earlier expected fixture exception',
  ...files.flatMap((path,i)=>Array.from({length:i===1?1:2},(_,j)=>[stamp+'FAIL '+path+' > case '+j,
    stamp+'AssertionError: expected result',...Array.from({length:10},()=>stamp+'assertion context')]).flat()),
  ...Array.from({length:5},(_,i)=>stamp+'##[error]AssertionError: summary '+i),
  stamp+'##[error]Process completed with exit code 1.'].join('\n');
 const evidence=failedWorkflowLogExcerpt(log);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory).slice(0,3),files);
 assert.deepEqual(rankSourcePaths(evidence,inventory).slice(0,3),files);
 assert.ok(evidence.includes('Process completed with exit code 1'));
 assert.ok(evidence.length<=3600);
 assert.ok(!workflowLogSourcePaths(evidence,inventory.filter(entry=>entry.path===files[0])).includes(files[1]));
});

test('oversized assertion payloads do not erase reserved failed-suite headers',()=>{
 const files=['tests/unit/host-shop-content-agreement.test.tsx','tests/unit/program-holder-full-forms-acknowledgements.test.ts','tests/unit/program-holder-full-forms-signature.test.ts'];
 const inventory=[...passing,...files].map(path=>({type:'blob',path}));
 const log=[...files.flatMap(path=>[stamp+'FAIL '+path+' > case',
  stamp+'AssertionError: token=private-fixture '+('large context 😀 '.repeat(120)),
  stamp+'at '+path+':1:2',...Array.from({length:10},()=>stamp+'cleanup')]),
  stamp+'##[error]Process completed with exit code 1.'].join('\n');
 const evidence=failedWorkflowLogExcerpt(log);
 assert.deepEqual(workflowLogSourcePaths(evidence,inventory).slice(0,3),files);
 assert.deepEqual(rankSourcePaths(evidence,inventory).slice(0,3),files);
 assert.ok(files.every(path=>evidence.includes('FAIL '+path)));
 assert.ok(evidence.includes('Process completed with exit code 1'));
 assert.ok(!evidence.includes('private-fixture'));
 assert.ok(!/[\uD800-\uDFFF]/u.test(evidence));
 assert.ok(evidence.length<=3600);
});
