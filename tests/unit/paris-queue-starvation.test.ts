import { beforeEach, expect, it, vi } from 'vitest';
import { applyParisFixtureOr } from './paris-fixture-query';
import { createParisClaimFixture } from './paris-claim-fixture';
import { markerWitnessFixture } from '../../scripts/gcp/release-marker-origin-fixture.mjs';
let claim: ReturnType<typeof createParisClaimFixture>;
const h = vi.hoisted(() => ({ queue: [] as any[], active: [] as any[], concurrentOwner:false, writes: [] as any[], token: true, claimLost: false, dispositionLost: false, sourceError: false, stageLookups: [] as any[], releases: [] as any[], olderReleases: [] as any[], enqueues: [] as any[], persisted: new Map<string, any>(), transitions:new Map<string, any>(), markerSource:false, marker:null as ReturnType<typeof markerWitnessFixture>|null, pilot:null as string|null }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/devstudio/paris-openhands-readiness', () => ({ probeOpenHandsReadiness: async () => ({ verified: true, status: 'read_authorization_verified' }) }));
vi.mock('@/lib/ai/providers/owned-model-health.mjs', () => ({ probeOwnedModel: async () => ({ verified: true, status: 'reachable' }) }));
vi.mock('@/lib/ai/runtime/repair-reconciliation', () => ({ reconcileRecoveredRepairs: vi.fn() }));
vi.mock('@/lib/ai/runtime/repair-events', () => ({ readRecentRepairEvents: async () => [] }));
vi.mock('@/lib/devstudio/workflow-github-context', () => ({ currentWorkflowGitHubToken: () => h.token ? 'workflow-only-test' : null }));
vi.mock('@/lib/devstudio/github-token', () => ({ getGitHubHeaders: async () => ({}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({
  rpc(name:string,args:any) {
    const row=[...h.queue.map(row=>({status:'queued',ledger_revision:0,...row})),...h.active,...h.persisted.values()]
      .map(row=>({...row,...h.transitions.get(row.id)})).find(row=>row.id===args.p_repair_id);
    return claim.rpc(name,args,h.claimLost?null:row,values=>{
      h.writes.push({values,filters:{id:args.p_repair_id,ledger_revision:args.p_revision,attempt_count:args.p_attempt,status:'queued'}});
      h.transitions.set(row.id,{...row,...values});
    });
  },
  from(table: string) {
  const filters: Record<string, any> = {};
  const neqFilters: Record<string, any> = {};
  let values: any;
  let exact=false, projection='', limitN: number|undefined, single=false;
  let insertion: {value:any;options:any}|undefined;
  const disjunctions:string[]=[];
  const q: any = {
    select: (columns:string,options?:{count?:string}) => {
      projection=columns; exact=options?.count==='exact'; return q;
    }, order: () => q, limit: (n: number) => { limitN = n; return q; }, range: (from: number,to: number) => { expect(to).toBeGreaterThanOrEqual(from); return q; }, gte: () => q,
    eq: (key: string, value: any) => { filters[key] = value; return q; },
    neq: (key: string, value: any) => { neqFilters[key] = value; return q; },
    in: (key: string, value: any) => { filters[key] = value; return q; },
    or(expression:string) { disjunctions.push(expression); return q; },
    update: (update: any) => { values = update; return q; },
    upsert: (value: any, options: any) => { insertion={value,options}; return q; },
    single: () => { single = true; return q; }, maybeSingle: () => { single = true; return q; },
    then(resolve: any) {
      let data: any = [];
      if (table === 'paris_autopilot_policy') data = { enabled: true, actor_id: 'owner', pilot_repair_id: h.pilot };
      if (table === 'profiles') data = { role: 'admin' };
      if (table === 'paris_code_repairs') {
        const rows=()=>[...h.queue.map(row=>({status:'queued',ledger_revision:0,...row})),...h.active,...h.persisted.values()]
          .map(row=>({...row,...h.transitions.get(row.id)}));
        if(insertion) {
          const {value,options}=insertion;
          expect(options).toMatchObject({onConflict:'fingerprint',ignoreDuplicates:true});
          expect(value.fingerprint).toEqual(expect.any(String));
          h.enqueues.push(insertion);
          if(rows().some(row=>row.fingerprint===value.fingerprint))data=null;
          else{
            const inserted={id:'release-repair-'+(h.persisted.size+1),ledger_revision:0,attempt_count:0,
              attempt_history:[],workflow_run_id:null,...value};
            h.persisted.set(value.fingerprint,inserted);
            data=inserted;
          }
        } else if (values) {
          h.writes.push({ values, filters: { ...filters } });
          // The post-claim history write uses the new revision and dispatched status.
          const historyWrite = filters.status === 'dispatched' && Array.isArray(values.attempt_history)
            && !('attempt_count' in values) && !('attempt_count' in filters);
          const matching=rows().find(row=>row.id===filters.id&&row.status===filters.status&&
            row.ledger_revision===filters.ledger_revision&&(historyWrite || row.attempt_count===filters.attempt_count));
          if(matching&&(values.status==='dispatched'?!h.claimLost:!h.dispositionLost)){
            const updated={...matching,...values,ledger_revision:filters.ledger_revision+1};
            h.transitions.set(updated.id,updated);
            data={id:updated.id,ledger_revision:updated.ledger_revision};
          }else data=null;
        } else if (!single && (filters.fingerprint !== undefined || filters.source_job_id !== undefined)) {
          // enqueueParisRepair's generation pre-checks (Dec 26, 2026)
          // await fingerprint/source lists directly: live receipts
          // (status != 'failed') first, then failed generations.
          data = rows().filter(row =>
            (filters.fingerprint === undefined || row.fingerprint === filters.fingerprint) &&
            (filters.source_job_id === undefined || row.source_job_id === filters.source_job_id) &&
            (filters.status === undefined || row.status === filters.status) &&
            (neqFilters.status === undefined || row.status !== neqFilters.status));
        } else if (filters.id) data = rows().find(row => row.id === filters.id) ?? null;
        else if (filters.fingerprint) data = rows().find(row=>row.fingerprint===filters.fingerprint)??null;
        else if (filters.status === 'queued' || filters.status === 'blocked') data = rows().filter(row=>row.status===filters.status);
        else if (Array.isArray(filters.status) && filters.status.includes('patching')) {
          data = h.active.filter(row=>filters.status.includes(row.status));
          // A concurrent owner appearing mid-tick, visible to every
          // active-set read with a fully shaped row (the capacity count
          // goes through the validated inventory read, not a bare id
          // projection).
          if(h.concurrentOwner) data=[{id:'33333333-3333-4333-8333-333333333333',status:'dispatched',workflow_run_id:null,updated_at:new Date().toISOString()}];
        }
      }
      if (table === 'ultimate_build_jobs' && filters.id) {
        if (h.sourceError) return Promise.resolve(resolve({ data: null, error: new Error('source lookup failed') }));
        data = { id: filters.id, build_id: filters.id, job_type: 'lesson_autopilot:test:media', status: 'failed', last_error: 'quality failure' };
      } else if (table === 'ultimate_build_jobs' && filters.build_id) {
        h.stageLookups.push({...filters});
        data = { id: filters.build_id, build_id: filters.build_id, status: 'failed' };
      }
      if (table === 'ultimate_course_builds') data = { id: filters.id, status: 'building', profile: { ownerPaused: filters.id === 'paused' }, findings: [] };
      const selected=applyParisFixtureOr(data,disjunctions);
      const sliced=Array.isArray(selected)&&limitN!==undefined?selected.slice(0,limitN):selected;
      return Promise.resolve(resolve({ data:sliced, count:exact && Array.isArray(selected)?selected.length:null, error:null }));
    },
  };
  return q;
} }) }));
import { tickParisCodeRepairs } from '@/lib/ai/runtime/code-repair';
async function expectQueuedClaim(repairId: string) {
  const result = await tickParisCodeRepairs({ workflowOwnedDispatch: true });
  claim.expectClaim(result, repairId, h.transitions.get(repairId));
}
beforeEach(() => {
  claim = createParisClaimFixture();
  vi.unstubAllEnvs();
  h.queue = []; h.active = []; h.concurrentOwner=false; h.writes = []; h.stageLookups = []; h.releases = []; h.olderReleases = []; h.enqueues = []; h.persisted.clear(); h.transitions.clear(); h.markerSource=false;h.marker=null;h.token = true; h.claimLost = false; h.dispositionLost = false; h.sourceError = false; h.pilot = null;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const evidence=h.marker?.request(url);if(evidence)return evidence;
    if (url.includes('/actions/runs?')) return Response.json({workflow_runs:h.releases});
    if (url.includes('/git/ref/heads/main')) return Response.json({object:{sha:'a'.repeat(40)}});
    if(url.includes('/contents/scripts/gcp/claim-approved-release.mjs?ref=')&&h.markerSource)return Response.json({type:'file'});
    if (url.includes('/git/ref/tags/efh-approved-release-claim-')||
        url.includes('/contents/scripts/gcp/claim-approved-release.mjs?ref=')) return new Response(null,{status:404});
    const direct=url.match(/\/actions\/runs\/(\d+)$/);
    if (direct) {
      const run=[...h.releases,...h.olderReleases].find(x=>x.id===Number(direct[1]));
      return run?Response.json(run):new Response(null,{status:404});
    }
    if (/\/actions\/runs\/\d+(?:\/attempts\/\d+)?\/jobs\?/.test(url)) return Response.json({total_count:0,jobs:[]});
    throw Error('Unexpected fixture request: '+url);
  }));
});
it('durably hands a failed deployment to PARIS while preserving the active repair and duplicate incident identity', async () => {
 // Capacity pinned to the historical single-flight value: with the
 // house full at one, the tick records the incident and stands down,
 // exactly the pre-parallelism behavior this test was written against.
 vi.stubEnv('PARIS_MAX_CONCURRENT_REPAIRS','1');
 h.active=[{id:'33333333-3333-4333-8333-333333333333',status:'dispatched',updated_at:new Date().toISOString()}];
 h.releases=[{id:42,run_attempt:1,head_branch:'main',head_sha:'a'.repeat(40),path:'.github/workflows/deploy-google-lms-trigger.yml',event:'workflow_dispatch',status:'completed',conclusion:'failure'}];
 for(let tick=0;tick<2;tick++)expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({active:true,dispatched:0});
 expect(h.writes).toEqual([]);
 // Dec 26, 2026: the second tick's enqueue is absorbed by
 // enqueueParisRepair's live-receipt pre-check — the durable row from
 // the first tick is returned before any upsert, so exactly one
 // upsert ever lands for the incident.
 expect(h.enqueues).toHaveLength(1);
 expect(h.enqueues[0].value).toMatchObject({actor_id:'owner',status:'queued',goal:expect.stringContaining('failed production release 42')});
 expect(h.enqueues[0].value.fingerprint).toBe(`deployment:.github/workflows/deploy-google-lms-trigger.yml:${'a'.repeat(40)}`);
 expect(h.enqueues[0].options).toMatchObject({onConflict:'fingerprint',ignoreDuplicates:true});
 expect(h.persisted.size).toBe(1);
 expect([...h.persisted.values()][0].fingerprint).toBe(h.enqueues[0].value.fingerprint);
});
it('rebinds an untouched same-commit incident in place, then dispatches the same row at its new revision', async()=>{
 const sha='a'.repeat(40),path='.github/workflows/deploy-google-lms-trigger.yml';
 const current={id:42,run_attempt:2,head_branch:'main',head_sha:sha,path,event:'workflow_dispatch',status:'completed',conclusion:'failure'};
 h.releases=[current];h.olderReleases=[{...current,id:41,run_attempt:1}];
 const oldGoal=`Diagnose and correct failed production release 41 at exact main commit ${sha}. Workflow: ${path}. Attempt: 1.`;
 const fingerprint=`deployment:${path}:${sha}`;
 h.queue=[{id:'original-row',status:'queued',attempt_count:0,attempt_history:[],source_job_id:null,workflow_run_id:null,
  candidate:null,release_sha:null,dispatched_at:null,error_code:null,verification:null,goal:oldGoal,fingerprint}];
 await expectQueuedClaim('original-row');
 // Dec 26, 2026: enqueueParisRepair's live-receipt pre-check returns
 // the existing queued row for this fingerprint before any upsert —
 // the tick then rebinds that very row in place (the writes below).
 expect(h.enqueues).toEqual([]);
 expect(h.writes[0]).toMatchObject({filters:{id:'original-row',ledger_revision:0,attempt_count:0,status:'queued'},
  values:{goal:expect.stringContaining('release 42'),verification:{queuedWorkflowRebindings:[{originalGoal:oldGoal}]}}});
 expect(h.writes[0].values).not.toHaveProperty('attempt_count');
 expect(h.writes[1]).toMatchObject({filters:{id:'original-row',ledger_revision:1,attempt_count:0,status:'queued'},
  values:{status:'dispatched',attempt_count:1}});
});
it('advances past a paused source to the next eligible repair without dispatching the paused build', async () => {
  h.queue = [{ id: 'paused-repair', attempt_count: 0, source_job_id: 'paused' }, { id: 'eligible', attempt_count: 1, source_job_id: null }];
  // Pilot admission was removed entirely on the owner's order
  // (Dec 23, 2026). The policy row still carries a pilot pointer
  // naming the PAUSED row — it is never consulted: one tick
  // dispositions the paused row AND dispatches the eligible row.
  // The paused build is never dispatched.
  h.pilot = 'paused-repair';
  await expectQueuedClaim('eligible');
  // Owner cure (Dec 23, 2026): the paused source's repair STAYS QUEUED
  // with its disposition and named input recorded on the row — it is
  // never parked in a blocked state.
  expect(h.writes[0]).toMatchObject({ values: { status: 'queued', error_code: 'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE', verification: { queuedDisposition: { state: 'blocked', errorCode: 'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE' } } }, filters: { id: 'paused-repair', status: 'queued', attempt_count: 0 } });
  expect(h.writes[1]).toMatchObject({ values: { status: 'dispatched', attempt_count: 2 }, filters: { id: 'eligible', status: 'queued', attempt_count: 1 } });
});
it('returns without dispatch when every scanned source is paused', async () => {
  h.queue = [{ id: 'paused-repair', attempt_count: 0, source_job_id: 'paused' }];
  h.pilot = 'some-other-repair';
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).toMatchObject({ dispatched: 0, reason: 'NO_ELIGIBLE_REPAIR_IN_SCANNED_QUEUE' });
  expect(h.writes.length).toBeGreaterThan(0);
  expect(h.writes.every(w => w.values.status === 'queued')).toBe(true);
  expect(h.writes.every(w => w.values.status !== 'blocked')).toBe(true);
});
it('rejects a lost compare-and-swap on paused-source disposition without dispatch', async () => {
  h.queue = [{ id: 'paused-repair', attempt_count: 0, source_job_id: 'paused' }];
  h.dispositionLost = true;
  await expect(tickParisCodeRepairs({ workflowOwnedDispatch: true })).rejects.toThrow('PARIS_REPAIR_DISPOSITION_LOST_CAS');
  expect(h.writes).toHaveLength(1);
  expect(h.writes[0]).toMatchObject({
    values: { status: 'queued', error_code: 'SOURCE_REPAIR_INELIGIBLE_CURRENT_STATE' },
    filters: { id: 'paused-repair', status: 'queued', attempt_count: 0 },
  });
});

it('does not spend an attempt when the house fills between inventory and claim', async () => {
  // Bounded parallelism (Dec 24, 2026): the pre-claim recheck is a count
  // against the cap. With the cap pinned to one, a concurrent owner
  // appearing mid-tick fills the house and the candidate keeps waiting
  // — no claim write, no attempt spent.
  vi.stubEnv('PARIS_MAX_CONCURRENT_REPAIRS','1');
  h.queue = [{ id: 'eligible', attempt_count: 0, source_job_id: null }];
  h.concurrentOwner = true;
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).toMatchObject({
    dispatched: 0, active: true, atCapacity: true, reason: 'PARIS_REPAIR_AT_CAPACITY',
  });
  expect(h.writes).toEqual([]);
});
it('admits alongside a concurrent owner while capacity remains', async () => {
  // The serialize ruling (Dec 27, 2026) changed the default cap to one.
  // This test exercises the machinery's bounded-parallelism path, so it
  // pins the cap explicitly: one active owner plus this claim is two
  // concurrent repairs under a cap of three.
  vi.stubEnv('PARIS_MAX_CONCURRENT_REPAIRS', '3');
  h.queue = [{ id: 'eligible', attempt_count: 0, source_job_id: null }];
  h.concurrentOwner = true;
  await expectQueuedClaim('eligible');
});
it('cannot dispatch after losing the compare-and-set claim', async () => {
  h.queue = [{ id: 'eligible', attempt_count: 0, source_job_id: 'failed' }]; h.claimLost = true;
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).not.toHaveProperty('dispatchRequired');
  claim.expectNoClaim();
});
it('preserves an active repair and refuses a background call without workflow authority', async () => {
  // Pin capacity above the single active repair so the scan, rather
  // than the serialize ruling's default cap of one, decides this case.
  vi.stubEnv('PARIS_MAX_CONCURRENT_REPAIRS', '3');
  h.active = [{ id: '33333333-3333-4333-8333-333333333333', status: 'dispatched', updated_at: new Date().toISOString() }];
  // Bounded parallelism (Dec 24, 2026): one active repair no longer
  // stands the tick down by itself — the tick scans, finds no queued
  // work, and leaves the active repair exactly as it was.
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).toMatchObject({ dispatched: 0, reason: 'NO_ELIGIBLE_REPAIR_IN_SCANNED_QUEUE' });
  expect(h.writes).toEqual([]);
  h.token = false;
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).toMatchObject({ awaitingWorkflow: true });
  expect(h.writes).toEqual([]);
});
it('propagates source failures instead of treating missing evidence as eligibility', async () => {
  h.queue = [{ id: 'unknown', attempt_count: 0, source_job_id: 'failed' }]; h.sourceError = true;
  await expect(tickParisCodeRepairs({ workflowOwnedDispatch: true })).rejects.toThrow('source lookup failed');
  expect(h.writes).toEqual([]);
});

it('matches a source repair to its exact lesson stage, not an unrelated sibling in the build', async () => {
 h.queue = [{ id: 'eligible', attempt_count: 0, source_job_id: 'failed' }];
 await expectQueuedClaim('eligible');
 expect(h.stageLookups).toContainEqual(expect.objectContaining({build_id:'failed',job_type:'lesson_autopilot:test:media'}));
});


it('retains pre-claim failure diagnostics once without queuing or spending attempts', async () => {
  const sha='a'.repeat(40);
  h.markerSource=true;
  h.releases=[{id:42,run_attempt:1,head_branch:'main',head_sha:sha,
    head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},
    path:'.github/workflows/release-approved-google-web.yml',event:'workflow_dispatch',
    status:'completed',conclusion:'failure'}];
  for(let i=0;i<2;i++)expect(await tickParisCodeRepairs({workflowOwnedDispatch:true})).toMatchObject({dispatched:0});
  expect(h.persisted.size).toBe(1);
  // The observation enters as 'queued' (the only insert the ledger
  // guard admits) carrying its diagnostic evidence...
  expect([...h.persisted.values()]).toMatchObject([{status:'queued',attempt_count:0,error_code:'ORIGINAL_RELEASE_OWNER_UNVERIFIED',
    verification:{unclaimedReleaseObservation:{runId:42,runAttempt:1,verified:false}}}]);
  expect(h.enqueues).toHaveLength(2);
  // ...and is settled as a terminal 'failed' record in the same pass
  // (owner cure, Dec 23, 2026): exactly one guarded write across both
  // ticks, with the reason and retry path recorded — never a blocked
  // or queued resting state, and no attempt spent.
  expect(h.writes).toHaveLength(1);
  expect(h.writes[0]).toMatchObject({values:{status:'failed',error_code:'ORIGINAL_RELEASE_OWNER_UNVERIFIED',
    verification:{terminalDisposition:{state:'failed',errorCode:'ORIGINAL_RELEASE_OWNER_UNVERIFIED',reason:expect.any(String),retryPath:expect.any(String)}}},
    filters:{id:'release-repair-1',status:'queued',attempt_count:0}});
  expect(h.transitions.get('release-repair-1')).toMatchObject({status:'failed',attempt_count:0});
});
it('admits only the failed controller bound by exact provider witness, not an inherited sibling',async()=>{
  const sha='a'.repeat(40);
  h.marker=markerWitnessFixture({sha,tagObjectSha:'b'.repeat(40),runId:42});
  const owned={id:42,run_attempt:1,head_branch:'main',head_sha:sha,
    head_repository:{full_name:'elevate-for-humanity/Elevate-lms'},
    path:'.github/workflows/release-approved-google-web.yml',event:'workflow_dispatch',
    status:'completed',conclusion:'failure'};
  h.releases=[{...owned,id:44,path:'.github/workflows/deploy-google-lms-trigger.yml'},owned];
  await expectQueuedClaim('release-repair-1');
  expect(h.enqueues).toHaveLength(1);
  expect(h.enqueues[0].value).toMatchObject({fingerprint:`deployment:${owned.path}:${sha}`,status:'queued'});
  expect(h.writes).toHaveLength(1);
  expect(h.writes[0]).toMatchObject({values:{status:'dispatched',attempt_count:1},filters:{ledger_revision:0,status:'queued'}});
});
it('claims a queued repair at attempt_count 2 like any other — the attempt ceiling is gone (owner directive, Dec 26, 2026)', async () => {
  // Elizabeth's ruling removed the attempt limit outright: attempts
  // are recorded, never a cap. A queued row at attempt_count 2 is
  // claim-admissible and is claimed in this pass (attempt 3 recorded
  // by the claim), never settled as PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED.
  h.queue = [{ id: 'spent-queued', attempt_count: 2, attempt_history: [], source_job_id: null, workflow_run_id: null, candidate: null, release_sha: null, verification: null, goal: 'Fix the thing', fingerprint: 'manual:spent' }];
  await expectQueuedClaim('spent-queued');
  expect(h.writes.some(w => w.values.error_code === 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED')).toBe(false);
  expect(h.writes.every(w => w.values.status !== 'blocked')).toBe(true);
});
it('re-drives a blocked repair into the queue and claims it in the same pass (owner cure)', async () => {
  // The row's error is requeue_eligible under the settled backlog
  // classifier (TIME_BUDGET): the auto-advance gate leaves it to the
  // ordinary paths. (An unrecognised detail is requeue_eligible too
  // since classifier v7 — it is gated only when a named demotion
  // applies, as in the spent-blocked test below.)
  h.queue = [{ id: 'stuck-blocked', status: 'blocked', attempt_count: 0, attempt_history: [], source_job_id: null, workflow_run_id: null, candidate: null, release_sha: null, dispatched_at: null, error_code: 'PARIS_PATCH_FAILED: TIME_BUDGET', verification: null, goal: 'Fix the thing', fingerprint: 'manual:stuck', updated_at: '2026-12-20T00:00:00.000Z' }];
  await expectQueuedClaim('stuck-blocked');
  const redrive = h.writes.find(w => w.values.status === 'queued' && Array.isArray(w.values.attempt_history));
  expect(redrive).toMatchObject({ filters: { id: 'stuck-blocked', status: 'blocked', attempt_count: 0 }, values: { error_code: null, attempt_history: [{ retryReason: 'blocked-redrive' }] } });
  expect(h.writes.some(w => w.values.status === 'dispatched')).toBe(true);
  expect(h.writes.every(w => w.values.status !== 'blocked')).toBe(true);
});
it('leaves a budget-spent blocked repair gated in the remainder pass — a named demotion holds it, not the attempt ceiling (owner directive, Dec 26, 2026)', async () => {
  // With the attempt ceiling removed, this row is no longer settled
  // as a terminal failure for reaching attempt_count 2. Since
  // classifier v7 (Dec 31, 2026) the unrecognised detail in
  // 'PARIS_PATCH_FAILED: boom' is itself requeue_eligible — what
  // holds this row is the classifier's named demotion: a requeue at
  // attempt_count 2 would be a generic third attempt, which a prior
  // recovery cannot authorize, so the row demotes to the
  // specialized-recovery manual review and the remainder pass
  // records the auto-advance gate and leaves it blocked, exactly
  // like the d94c4c8d gate below. No failed write, no budget code.
  h.queue = [{ id: 'spent-blocked', status: 'blocked', attempt_count: 2, attempt_history: [], source_job_id: 'some-job', workflow_run_id: null, candidate: null, release_sha: null, dispatched_at: null, error_code: 'PARIS_PATCH_FAILED: boom', verification: null, goal: 'Fix the thing', fingerprint: 'manual:spent-blocked', updated_at: '2026-12-20T00:00:00.000Z' }];
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).toMatchObject({ dispatched: 0 });
  expect(h.writes.some(w => w.values.status === 'failed')).toBe(false);
  expect(h.writes.some(w => w.values.error_code === 'PARIS_REPAIR_ATTEMPT_BUDGET_EXHAUSTED')).toBe(false);
  const note = h.writes.find(w => w.filters.id === 'spent-blocked' && w.values.verification?.autoAdvanceGate);
  expect(note?.values.verification?.autoAdvanceGate).toMatchObject({ disposition: 'manual_review', reasonCode: 'PATCH_FAILURE_SPECIALIZED_RECOVERY_REQUIRED' });
  expect(h.transitions.get('spent-blocked')).toMatchObject({ status: 'blocked' });
});
it('runs two repairs concurrently: a queued repair is claimed while another is already active (bounded parallelism)', async () => {
  // The default cap is one under the serialize ruling; this machinery
  // test pins a cap that leaves room for the second concurrent repair.
  vi.stubEnv('PARIS_MAX_CONCURRENT_REPAIRS', '3');
  h.active = [{ id: '33333333-3333-4333-8333-333333333333', status: 'dispatched', workflow_run_id: null, updated_at: new Date().toISOString() }];
  h.queue = [{ id: 'eligible', attempt_count: 0, source_job_id: null }];
  await expectQueuedClaim('eligible');
  // The already-active repair is never written by the claim.
  expect(h.writes.every(w => w.filters.id !== '33333333-3333-4333-8333-333333333333')).toBe(true);
  expect(h.writes.some(w => w.filters.id === 'eligible' && w.values.status === 'dispatched')).toBe(true);
});
it('holds the queue at capacity as a named waiting state, not an error (bounded parallelism)', async () => {
  const now = new Date().toISOString();
  h.active = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
    .map(id => ({ id, status: 'dispatched', workflow_run_id: null, updated_at: now }));
  h.queue = [{ id: 'eligible', attempt_count: 0, source_job_id: null }];
  expect(await tickParisCodeRepairs({ workflowOwnedDispatch: true })).toMatchObject({
    dispatched: 0, active: true, atCapacity: true, activeCount: 3, reason: 'PARIS_REPAIR_AT_CAPACITY',
  });
  expect(h.writes).toEqual([]);
});
it('never runs two repairs on the same target: a queued generation of an active source waits untouched', async () => {
  // Pin capacity above the active repair so target occupancy, not the
  // serialize ruling's default cap of one, is what holds the queued row.
  vi.stubEnv('PARIS_MAX_CONCURRENT_REPAIRS', '3');
  const now = new Date().toISOString();
  h.active = [{ id: '44444444-4444-4444-8444-444444444444', status: 'deploying', workflow_run_id: null, release_sha: null, source_job_id: 'shared-source', updated_at: now }];
  h.queue = [{ id: 'next-generation', attempt_count: 0, source_job_id: 'shared-source' }];
  const result = await tickParisCodeRepairs({ workflowOwnedDispatch: true });
  expect(result).toMatchObject({ dispatched: 0, reason: 'NO_ELIGIBLE_REPAIR_IN_SCANNED_QUEUE' });
  expect((result as any).queueScan?.targetOccupied).toBe(1);
  // No claim, no disposition write: the row simply stays queued.
  expect(h.writes.every(w => w.filters.id !== 'next-generation')).toBe(true);
});
it('never auto-advances a gated owner-observation repair through the remainder pass (the d94c4c8d defect)', async () => {
  // The Dec 24, 2026 incident shape: an evidence-only release-ownership
  // observation resting blocked under REPAIR_DISPATCH_FAILED_UNCONFIRMED
  // (manual_review by design), claim-admissible on counters alone. The
  // remainder pass re-drove exactly this row into the active slot.
  h.persisted.set('deployment:observation', {
    id: 'd94c4c8d-25f0-4b59-bd52-d5de2a3c8b6c', status: 'blocked', attempt_count: 1, attempt_history: [],
    ledger_revision: 0, source_job_id: null, workflow_run_id: null, candidate: null, release_sha: null,
    dispatched_at: null, error_code: 'REPAIR_DISPATCH_FAILED_UNCONFIRMED', actor_id: 'owner',
    fingerprint: 'deployment:observation', goal: 'Resolve protected release ownership before acting on the observed failure',
    verification: { unclaimedReleaseObservation: { runId: 49058274996, runAttempt: 1, verified: false } },
    updated_at: '2026-12-24T21:49:39.000Z',
  });
  const result = await tickParisCodeRepairs({ workflowOwnedDispatch: true });
  expect(result).not.toMatchObject({ dispatchRequired: true });
  claim.expectNoClaim();
  // The row is never re-driven, claimed, or terminal-settled: every
  // write that touches it (the gate note) leaves it blocked.
  for (const write of h.writes.filter(w => w.filters.id === 'd94c4c8d-25f0-4b59-bd52-d5de2a3c8b6c'))
    expect(write.values.status ?? 'blocked').toBe('blocked');
  const final = h.transitions.get('d94c4c8d-25f0-4b59-bd52-d5de2a3c8b6c');
  if (final) expect(final.status).toBe('blocked');
  // And the gate is recorded on the row, naming why it did not move.
  const note = h.writes.find(w => w.filters.id === 'd94c4c8d-25f0-4b59-bd52-d5de2a3c8b6c' && w.values.verification?.autoAdvanceGate);
  expect(note?.values.verification?.autoAdvanceGate).toMatchObject({ disposition: 'manual_review', reasonCode: 'RELEASE_OWNERSHIP_REVIEW' });
});
