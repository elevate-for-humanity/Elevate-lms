import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {runMonitor} from '../helpers/paris-monitor-harness.mjs';
const workflow=readFileSync('.github/workflows/paris-code-repair.yml','utf8');
const repair='11111111-1111-4111-8111-111111111111';
const admission='33333333-3333-4333-8333-333333333333';
const nonce='44444444-4444-4444-8444-444444444444';
const main='a'.repeat(40);
const receipt={scope:'single-repair',repairId:repair,admissionId:admission,dispatchNonce:nonce,expectedMainSha:main};
test('the actual monitor issues one nonce-bound POST and observes a lost acknowledgment without redispatch',()=>{
 const result=runMonitor({health:{ready:true,agenticExecutorReady:true,commit:main},dispatch_required:true,dispatch_error:true,tick_receipt:receipt});
 assert.equal(result.failure,'CalledProcessError');assert.equal(result.dispatches.length,1);
 assert.deepEqual(result.phases,['auth-diagnostic','tick','dispatch-observe']);
 assert.ok(result.dispatches[0].includes('inputs[admission_id]='+admission));
 assert.ok(result.dispatches[0].includes('inputs[dispatch_nonce]='+nonce));
});
test('the actual monitor refuses the POST when main moved after the atomic claim',()=>{
 const result=runMonitor({health:{ready:true,agenticExecutorReady:true,commit:main},dispatch_required:true,tick_receipt:receipt,main_sha:'b'.repeat(40)});
 assert.equal(result.failure,'PARIS_ADMISSION_SOURCE_CHANGED');assert.deepEqual(result.dispatches,[]);
});
test('the actual monitor observes a successful POST once without treating acknowledgment as worker evidence',()=>{
 const result=runMonitor({health:{ready:true,agenticExecutorReady:true,commit:main},dispatch_required:true,tick_receipt:receipt});
 assert.equal(result.failure,null);assert.equal(result.dispatches.length,1);
 assert.deepEqual(result.phases,['auth-diagnostic','tick','dispatch-observe']);
});

const stage=workflow.slice(workflow.indexOf('      - name: Stage the PARIS patch'));
const block=stage.match(/python - <<'PY'\n([\s\S]*?)\n          PY/)[1];
const source=block.split('\n').map(line=>line.slice(10)).join('\n');
const harness=String.raw`
import contextlib,io,json,os,sys,tempfile,urllib.request,time
from unittest.mock import patch
case=json.load(sys.stdin); elapsed=0; identities=0; prepares=[]; failure=None
def sleep(seconds):
 global elapsed
 elapsed+=seconds
def respond(req,timeout=None):
 global identities
 if req.full_url.startswith('https://identity.fixture.invalid/'):
  identities+=1; data={'value':'fixture.signed.identity'}
 elif req.full_url.endswith('/api/cron/paris-code-repair'):
  prepares.append(json.loads(req.data))
  if case.get('never_visible') or len(prepares)<=case.get('pending',0): data={'pending':True,'provider':'internal','phase':'admission-binding'}
  else: data={'sha':'b'*40,'baseSha':'a'*40}
 else: raise AssertionError('Unexpected external operation')
 return io.BytesIO(json.dumps(data).encode())
with tempfile.NamedTemporaryFile() as output:
 env={'ADMIN_URL':'https://admin.fixture.invalid','REPAIR_ID':case['repair'],'ADMISSION_ID':case['admission'],'DISPATCH_NONCE':case['nonce'],
  'GITHUB_RUN_ID':'71','GH_TOKEN':'isolated-test-only','GITHUB_OUTPUT':output.name,
  'ACTIONS_ID_TOKEN_REQUEST_URL':'https://identity.fixture.invalid/token','ACTIONS_ID_TOKEN_REQUEST_TOKEN':'isolated-test-only',
  'PARIS_IDENTITY_HTTP_TIMEOUT_SECONDS':'10','PARIS_PREPARE_REQUEST_TIMEOUT_SECONDS':'30',
  'PARIS_REPAIR_BUDGET_MINUTES':'20','PARIS_REPAIR_MAX_TURNS':'1','PARIS_REPAIR_MAX_GENERATIONS':'1'}
 with patch.dict(os.environ,env,clear=True),patch('urllib.request.urlopen',respond),patch('time.monotonic',lambda:elapsed),patch('time.sleep',sleep),contextlib.redirect_stdout(io.StringIO()):
  try: exec(compile(case['source'],'prepare-workflow','exec'),{})
  except SystemExit as error: failure=str(error.code)
  except Exception as error: failure=type(error).__name__+': '+str(error)
 output.seek(0); result=output.read().decode()
print(json.dumps({'outputs':result,'identities':identities,'prepares':prepares,'elapsed':elapsed,'failure':failure}))
`;
function runPrepare(options={}){
 const result=spawnSync('python3',['-c',harness],{input:JSON.stringify({source,repair,admission,nonce,...options}),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
}
test('worker indexing delay uses bounded observation without spending planner turns and renews every signed request',()=>{
 const result=runPrepare({pending:3});
 assert.equal(result.failure,null);assert.equal(result.identities,4);assert.equal(result.prepares.length,4);
 assert.equal(result.elapsed,15);assert.match(result.outputs,/sha=bbbb/);
 assert.ok(result.prepares.every(body=>body.admissionId===admission&&body.dispatchNonce===nonce&&body.runId===71));
});
test('unobserved startup stops at its fixed deadline without consuming a new dispatch or planner generation',()=>{
 const result=runPrepare({never_visible:true});
 assert.equal(result.failure,'PARIS_ADMISSION_BINDING_DEADLINE');assert.equal(result.elapsed,120);
 assert.equal(result.identities,result.prepares.length);assert.equal(result.prepares.length,25);
 assert.equal(result.outputs,'');
});
