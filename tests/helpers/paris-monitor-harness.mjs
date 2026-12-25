import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const workflow=readFileSync(new URL('../../.github/workflows/paris-code-repair.yml',import.meta.url),'utf8');
const match=workflow.match(/python3 - <<'PYCODE'\n([\s\S]*?)\n          PYCODE/);
assert.ok(match,'Monitor must execute its Python 3 source on the JIT runner');
const block=match[1];
const source=block.split('\n').map(line=>line.slice(10)).join('\n');

// Run the actual monitor with isolated settings and intercepted external I/O.
// A missing fixture setting must not masquerade as a source-compatibility pass.
const harness=String.raw`
import contextlib,io,json,os,sys,tempfile,urllib.request,urllib.error,subprocess
from unittest.mock import patch
case=json.load(sys.stdin); urls=[]; phases=[]; dispatches=[]; timeouts=[]; failure=None
class Resp(io.BytesIO):
 def __init__(self,payload,status=200):
  super().__init__(payload); self.status=status
def respond(req,timeout=None):
 url=req.full_url; urls.append(url); timeouts.append(timeout)
 if url.endswith('/actions/workflows/paris-code-repair.yml/dispatches'):
  dispatches.append(req.data.decode())
  if case.get('dispatch_error'): raise urllib.error.HTTPError(url,500,'Dispatch Error',{},None)
  return Resp(b'',204)
 if url.endswith('/api/ready'): data=case['health']
 elif '/compare/' in url: data=case.get('comparison',{})
 elif '/actions/runs?' in url:
  if case.get('receipt_error'): raise urllib.error.HTTPError(url,403,'Forbidden',{},None)
  data={'workflow_runs':case.get('runs',[]),'total_count':case.get('runs_count',len(case.get('runs',[])))}
 elif '/contents/scripts/gcp/claim-approved-release.mjs?ref=' in url:
  source_status=case.get('source_status',404)
  if source_status!=200: raise urllib.error.HTTPError(url,source_status,'Source Lookup',{},None)
  data={'type':'file','path':'scripts/gcp/claim-approved-release.mjs'}
 elif '/git/ref/tags/' in url:
  if case.get('ref_error'): raise urllib.error.HTTPError(url,case['ref_error'],'Marker Error',{},None)
  if case.get('ref') is None: raise urllib.error.HTTPError(url,404,'Not Found',{},None)
  data=case['ref']
 elif '/git/tags/' in url:
  data=case['annotated']
 elif '/actions/runs/' in url and '/jobs?' in url:
  data=case['jobs_by_url'][url.split('/actions/runs/',1)[1]]
 elif '/actions/runs/' in url:
  run_id=url.rsplit('/',1)[1]
  if run_id not in case.get('run_by_id',{}): raise urllib.error.HTTPError(url,404,'Not Found',{},None)
  data=case['run_by_id'][run_id]
 elif url.endswith('/api/cron/paris-code-repair'):
  phase=json.loads(req.data)['phase']; phases.append(phase)
  if phase=='auth-diagnostic':
   data={'workflowAuthorization':'temporary-job-v1','diagnosticVersion':2,'plannerContinuation':'durable-turn-v1',
    'repository':{'ok':True},'contents':{'ok':True},'workflow':{'ok':True}}
  elif phase=='tick': data={'dispatchRequired':case.get('dispatch_required',False),'repairId':'fixture-repair','revision':6}
  elif phase=='dispatch-failure': data={'recorded':True}
  else: raise AssertionError('Unexpected phase: '+phase)
 else: raise AssertionError('Unexpected HTTP request: '+url)
 return io.BytesIO(json.dumps(data).encode())
def dispatch(args,**kwargs):
 dispatches.append(args)
 if case.get('dispatch_error'): raise subprocess.CalledProcessError(1,args)
 return subprocess.CompletedProcess(args,0)
with tempfile.NamedTemporaryFile() as output:
 env={'GITHUB_SHA':case['expected'],'GITHUB_REPOSITORY':'elevate-for-humanity/Elevate-lms',
  'GH_TOKEN':'test-only','PARIS_ID_TOKEN':'test-only','GITHUB_OUTPUT':output.name,
  'PARIS_ADMIN_ORIGIN':'https://admin.fixture.invalid',
  'PARIS_HEALTH_TIMEOUT_SECONDS':'15','PARIS_GITHUB_TIMEOUT_SECONDS':'20',
  'PARIS_PREFLIGHT_TIMEOUT_SECONDS':'30','PARIS_TICK_TIMEOUT_SECONDS':'60',
  'PARIS_DISPATCH_FAILURE_TIMEOUT_SECONDS':'17'}
 env.update(case.get('env',{}))
 with patch.dict(os.environ,env,clear=True),patch('urllib.request.urlopen',respond),patch('subprocess.run',dispatch),contextlib.redirect_stdout(io.StringIO()):
  try: exec(compile(case['source'],'monitor-workflow','exec'),{})
  except SystemExit as error:
   if error.code not in [None,0]: failure=str(error.code)
  except Exception as error: failure=type(error).__name__
 output.seek(0); result=output.read().decode()
print(json.dumps({'outputs':result,'urls':urls,'phases':phases,'dispatches':dispatches,'timeouts':timeouts,'failure':failure}))
`;

export function runMonitor(options={}) {
 const expected='a'.repeat(40),runtime='b'.repeat(40);
 const data={source,expected,health:{ready:true,agenticExecutorReady:true,commit:runtime},...options};
 const p=spawnSync('python3',['-c',harness],{input:JSON.stringify(data),encoding:'utf8'});
 assert.equal(p.status,0,p.stderr);
 return JSON.parse(p.stdout);
}
