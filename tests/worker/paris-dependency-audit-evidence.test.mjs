import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWorkflowLogExcerpt} from '../../lib/devstudio/paris-workflow-evidence.mjs';

const row=(label,value)=>`│ ${label.padEnd(19)} │ ${value} │`;
const table=(name,patched,path,continuation='')=>[
 '┌─────────────────────┬────────────────────────────────────────────────────────┐',
 row('high','Dependency vulnerability'),row('Package',name),
 row('Vulnerable versions','<'+patched.slice(2)),row('Patched versions',patched),
 row('Paths',path),...(continuation?[row('',continuation)]:[]),
 row('More info','https://github.com/advisories/GHSA-fixture'),
 '└─────────────────────┴────────────────────────────────────────────────────────┘',
];
const exit='##[error]Process completed with exit code 1.';
const audit=[...table('minimatch','>=11.0.7','.>eslint>minimatch'),
 ...table('ws','>=8.23.0','apps__admin>ws').flatMap(line=>line.includes('apps__admin>ws')?[line,row('',''),row('','.>@remotion/renderer>ws')]:[line]),
 ...table('ws','>=7.5.14','.>@next/bundle-analyzer>webpack-bundle-analyzer>ws'),
 ...Array.from({length:16},()=>table('tar','>=8.0.2','.>kokoro-js>@huggingface/transformers>onnxruntime-','node>tar')).flat(),
 '20 vulnerabilities found','Severity: 3 moderate | 17 high',exit,
 ...Array.from({length:40},(_,i)=>'cleanup '+i)];
for(const timestamp of ['', '2026-12-02T04:14:00.9203225Z ']){
 test('retains distinct dependency paths and patched versions '+(timestamp?'with timestamps':'without timestamps'),()=>{
  const excerpt=failedWorkflowLogExcerpt(audit.map(line=>timestamp+line).join('\n'));
  assert.match(excerpt,/minimatch.*>=11\.0\.7.*eslint>minimatch/);
  assert.match(excerpt,/ws.*>=8\.23\.0.*apps__admin>ws \| \.>@remotion\/renderer>ws/);
  assert.match(excerpt,/ws.*>=7\.5\.14.*webpack-bundle-analyzer>ws/);
  assert.match(excerpt,/tar.*>=8\.0\.2.*onnxruntime-node>tar/);
  assert.equal((excerpt.match(/tar.*>=8\.0\.2.*onnxruntime-node>tar/g)||[]).length,1);
  assert.match(excerpt,/20 vulnerabilities found/);
  assert.match(excerpt,/Process completed with exit code 1/);
  assert.ok(excerpt.length<=3600);
 });
}
test('audit diagnostics remain bounded and use existing credential redaction',()=>{
 const log=[...table('tar','>=8.0.2','.>tar token=fixture-secret'),...audit.slice(-43)].join('\n');
 const excerpt=failedWorkflowLogExcerpt(log,500);
 assert.match(excerpt,/tar.*>=8\.0\.2/);
 assert.doesNotMatch(excerpt,/fixture-secret/);
 assert.match(excerpt,/Process completed with exit code 1/);
 assert.ok(excerpt.length<=500);
});
test('ordinary table text with no positive audit summary is not elevated',()=>{
 const log=[...table('tar','>=8.0.2','.>tar'),...Array.from({length:20},()=> 'unrelated'),exit].join('\n');
 assert.doesNotMatch(failedWorkflowLogExcerpt(log),/tar/);
});

test('wrapped patched versions preserve all version alternatives',()=>{
 const log=[...table('fixture','>=1.2.3 <2.0.0 ||','.>fixture').flatMap(line=>line.includes('Patched versions')?[line,row('','>=3.4.5 <4.0.0')]:[line]),'1 vulnerability found',exit].join('\n');
 assert.match(failedWorkflowLogExcerpt(log),/patched >=1\.2\.3 <2\.0\.0 \|\| >=3\.4\.5 <4\.0\.0; path/);
});
test('large audits retain complete tuples, report omissions and preserve root and exit diagnostics',()=>{
 const root='lib/devstudio/root.ts(3,4): error TS2322: mismatch';
 const entries=Array.from({length:12},(_,i)=>table('fixture-'+i,'>=8.0.2','.>'+String(i%10).repeat(210)+'>end-'+i)).flat();
 const log=[root,'context','context','context',...entries,'12 vulnerabilities found','Severity: 12 high',exit].join('\n');
 for(const limit of [500,1200,3600]){
  const excerpt=failedWorkflowLogExcerpt(log,limit);
  const retained=excerpt.split('\n').filter(line=>line.startsWith('Dependency audit: '));
  if(limit>=1200) assert.ok(retained.length>0,'retain tuples when budget permits');
  for(const line of retained) assert.match(line,/^Dependency audit: fixture-(\d+); patched >=8\.0\.2; path \.>\d+>end-\1$/);
  if(retained.length<12) assert.match(excerpt,new RegExp((12-retained.length)+' (?:dependency audit )?tuples omitted'));
  assert.match(excerpt,/error TS2322: mismatch/);
  assert.match(excerpt,/12 vulnerabilities found/);
  assert.match(excerpt,/Process completed with exit code 1/);
  assert.ok(excerpt.length<=limit);
 }
});
test('when root failure evidence consumes the budget, omit audit tuples explicitly without cutting them',()=>{
 const log=['error TS2322: '+ 'x'.repeat(5000),...table('fixture','>=8.0.2','.>fixture'),'1 vulnerability found',exit].join('\n');
 const excerpt=failedWorkflowLogExcerpt(log,500);
 assert.match(excerpt,/error TS2322/);
 assert.match(excerpt,/1 dependency audit tuples omitted/);
 assert.match(excerpt,/Process completed with exit code 1/);
 assert.doesNotMatch(excerpt,/Dependency audit: fixture/);
 assert.ok(excerpt.length<=500);
});
