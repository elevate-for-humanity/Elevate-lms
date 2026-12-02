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
