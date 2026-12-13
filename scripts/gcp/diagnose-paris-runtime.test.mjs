import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseParisRuntime,summarizeParisLogs,summarizeRevisionStartupLogs} from './diagnose-paris-runtime.mjs';

test('runtime diagnostics preserve the exact known failure without exposing unrelated fields',()=>{
 const [result]=summarizeParisLogs([{timestamp:'2026-10-29T19:37:56Z',resource:{labels:{service_name:'elevate-admin-migration',revision_name:'revision'}},jsonPayload:{message:'[devstudio/chat] owned stream failed',error:{message:'Elevate LLM worker streaming request failed: HTTP 400',stack:'private-stack'},context:{token:'private-token',prompt:'private-prompt'}},httpRequest:{status:400,latency:'11.687s',requestUrl:'https://private.example/?token=secret'}}]);
 assert.equal(result.failure,'Elevate LLM worker streaming request failed: HTTP 400');
 assert.equal(result.httpStatus,400);assert.equal(result.latency,'11.687s');
 assert.ok(!JSON.stringify(result).includes('private'));
});
test('unrecognized provider payloads are never copied into diagnostics',()=>{
 const [result]=summarizeParisLogs([{textPayload:JSON.stringify({message:'[devstudio/chat] owned stream failed',error:{message:'secret credentials'}})}]);
 assert.equal(result.failure,'unclassified_provider_failure');assert.ok(!JSON.stringify(result).includes('secret'));
});
test('diagnostics use bounded read-only operations and propagate access failures',()=>{
 const calls=[];const report=diagnoseParisRuntime({run:args=>{calls.push(args);return args[0]==='logging'?'[]':JSON.stringify({spec:{template:{spec:{containerConcurrency:1,timeoutSeconds:300,containers:[{env:[{name:'SECRET',value:'private-secret'}],resources:{limits:{cpu:'4',memory:'8Gi'}}}]}}}});}});
 assert.equal(report.readOnly,true);assert.equal(calls.length,2);assert.deepEqual(calls[0].slice(0,2),['logging','read']);
 assert.deepEqual(calls[1].slice(0,3),['run','services','describe']);
 assert.equal(report.runtime.concurrency,1);assert.equal(report.runtime.resources.memory,'8Gi');
 assert.ok(!JSON.stringify(report).includes('private-secret'));
 assert.ok(calls[0].includes('--limit=50'));assert.ok(calls[0].includes('--freshness=4h'));
 assert.throws(()=>diagnoseParisRuntime({run:()=>{throw Error('permission_denied');}}),/permission_denied/);
});

test('system logs identify memory exhaustion without copying arbitrary log content',()=>{
 const [result]=summarizeParisLogs([{textPayload:'Memory limit of 8192 MiB exceeded. private diagnostic content'}]);
 assert.equal(result.runtimeFailure,'memory_limit_exceeded');assert.ok(!JSON.stringify(result).includes('private'));
});

test('Studio session diagnostics retain allowlisted upstream failures without exposing credentials',()=>{
 const events=summarizeParisLogs(['session_restore_failed','browser_unavailable','secret-token'].map(upstreamError=>({
  jsonPayload:{message:'[studio-browser] Session creation rejected',context:{status:503,upstreamError,ownerId:'private-owner',token:'private-token'}},
 })));
 assert.equal(events[0].browserFailure,'session_restore_failed');
 assert.equal(events[1].browserFailure,'browser_unavailable');
 assert.equal(events[2].browserFailure,'unclassified_browser_failure');
 assert.equal(events[0].upstreamStatus,503);
 assert.ok(!JSON.stringify(events).includes('private'));
 assert.ok(!JSON.stringify(events).includes('secret-token'));
 const calls=[];diagnoseParisRuntime({run:args=>{calls.push(args);return args[0]==='logging'?'[]':'{}';}});
 assert.match(calls[0][2],/\[studio-browser\] Session creation rejected/);
});

test('stalled revisions surface Ready condition, template state and classified startup signals only',()=>{
 const created='elevate-owned-cpu-llm-00010-wv4';
 const service={status:{latestCreatedRevisionName:created,latestReadyRevisionName:'elevate-owned-cpu-llm-00003-quw'},
  spec:{template:{spec:{containerConcurrency:2,timeoutSeconds:300,containers:[{resources:{limits:{cpu:'8',memory:'16Gi'}}}]},metadata:{annotations:{'run.googleapis.com/cpu-throttling':'false'}}}}};
 const revision={metadata:{name:created,annotations:{'run.googleapis.com/execution-environment':'gen2','run.googleapis.com/cpu-throttling':'false','run.googleapis.com/startup-cpu-boost':'true'}},
  spec:{containers:[{startupProbe:{tcpSocket:{port:8080},failureThreshold:1,periodSeconds:10},livenessProbe:{httpGet:{path:'/health'}}}]},
  status:{conditions:[{type:'Ready',status:'False',reason:'ContainerMissing',message:'The user-provided container failed to start.'},{type:'Active',status:'False',reason:'NotReady'}]}};
 const revisionLogs=[
  {textPayload:'MODEL_WATCHDOG_STARTUP_TIMEOUT private watchdog detail'},
  {textPayload:'startup probe failed: private probe detail'},
  {textPayload:'The user-provided container failed to start and listen on the port defined provided by the PORT=8080 environment variable. private container detail'},
  {textPayload:'MODEL_CHECKSUM_FAILED private checksum detail'},
 ];
 const calls=[];const report=diagnoseParisRuntime({run:args=>{calls.push(args);
  if(args[0]==='logging'&&args[2].includes(`revision_name="${created}"`))return JSON.stringify(revisionLogs);
  if(args[0]==='logging')return '[]';
  if(args[1]==='revisions')return JSON.stringify(revision);
  return JSON.stringify(service);}});
 assert.equal(calls.length,4);
 assert.deepEqual(calls[2].slice(0,3),['run','revisions','describe']);assert.equal(calls[2][3],created);
 assert.deepEqual(calls[2].slice(4),['--project','elegant-racer-299721','--region','us-east1','--format=json']);
 assert.ok(calls[3][2].includes('resource.type="cloud_run_revision"'));assert.ok(calls[3][2].includes(`resource.labels.revision_name="${created}"`));
 assert.ok(calls[3].includes('--freshness=24h'));assert.ok(calls[3].includes('--limit=50'));
 assert.equal(report.latestCreated,created);
 assert.equal(report.stalledRevision.name,created);
 assert.equal(report.stalledRevision.ready.status,'False');assert.equal(report.stalledRevision.ready.reason,'ContainerMissing');
 assert.equal(report.stalledRevision.ready.message,'The user-provided container failed to start.');
 assert.equal(report.stalledRevision.executionEnvironment,'gen2');
 assert.equal(report.stalledRevision.cpuThrottling,'false');assert.equal(report.stalledRevision.startupCpuBoost,'true');
 assert.deepEqual(report.stalledRevision.startupProbe,{tcpSocket:{port:8080},failureThreshold:1,periodSeconds:10});
 assert.deepEqual(report.stalledRevision.livenessProbe,{httpGet:{path:'/health'}});
 assert.deepEqual(report.stalledRevision.startupSignals,['MODEL_WATCHDOG_STARTUP_TIMEOUT','startup_probe_failed','container_failed_to_start','MODEL_CHECKSUM_FAILED']);
 assert.deepEqual(summarizeRevisionStartupLogs(revisionLogs),report.stalledRevision.startupSignals);
 assert.ok(!JSON.stringify(report).includes('private'));
 // Healthy path: created == ready keeps the bounded two-call contract.
 const healthy={status:{latestCreatedRevisionName:'elevate-owned-cpu-llm-00003-quw',latestReadyRevisionName:'elevate-owned-cpu-llm-00003-quw'},
  spec:{template:{spec:{containers:[{resources:{limits:{cpu:'8',memory:'16Gi'}}}]}}}};
 const healthyCalls=[];const healthyReport=diagnoseParisRuntime({run:args=>{healthyCalls.push(args);return args[0]==='logging'?'[]':JSON.stringify(healthy);}});
 assert.equal(healthyCalls.length,2);
 assert.equal(healthyReport.latestCreated,'elevate-owned-cpu-llm-00003-quw');
 assert.ok(!('stalledRevision' in healthyReport));
});
