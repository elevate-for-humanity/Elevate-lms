import { expect, it, vi } from 'vitest';
import {
  evaluateQueueWatch,
  recordQueueWatch,
  QUEUE_STUCK_AFTER_MS,
  DEPLOY_STALE_AFTER_MS,
  type QueueRunFact,
} from '@/lib/ai/paris/queue-watch';

vi.mock('server-only', () => ({}));

const NOW = new Date('2026-12-24T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const run = (over: Partial<QueueRunFact>): QueueRunFact => ({
  id: 1,
  workflow: 'paris-code-repair.yml',
  status: 'queued',
  conclusion: null,
  createdAt: ago(60 * 1000),
  event: 'schedule',
  ...over,
});

it('evaluator: a fresh queue is healthy', () => {
  const v = evaluateQueueWatch({ now: NOW, runs: [run({})], liveSha: null });
  expect(v.incidents).toEqual([]);
});

it('evaluator: a critical run queued past the threshold is an incident', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ createdAt: ago(QUEUE_STUCK_AFTER_MS + 60_000) })],
    liveSha: null,
  });
  expect(v.incidents).toHaveLength(1);
  expect(v.incidents[0]).toMatchObject({ kind: 'queue_stuck', runId: 1, key: 'queue-stuck:1' });
});

it('evaluator: a non-critical workflow can sit without an incident', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ workflow: 'some-experiment.yml', createdAt: ago(60 * 60_000) })],
    liveSha: null,
  });
  expect(v.incidents).toEqual([]);
});

it('evaluator: a started run is never an incident however old', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ status: 'in_progress', createdAt: ago(120 * 60_000) })],
    liveSha: null,
  });
  expect(v.incidents).toEqual([]);
});

it('evaluator: live lagging the main tip past the deploy threshold is an incident', () => {
  const v = evaluateQueueWatch({
    now: NOW,
    runs: [run({ id: 9, workflow: 'CI', status: 'completed', conclusion: 'success', event: 'push', headSha: 'abc123', createdAt: ago(DEPLOY_STALE_AFTER_MS + 60_000) })],
    liveSha: 'old999',
  });
  expect(v.mainSha).toBe('abc123');
  expect(v.incidents).toEqual([
    expect.objectContaining({ kind: 'deploy_stale', key: 'deploy-stale:abc123' }),
  ]);
});

it('evaluator: live equal to the tip is healthy; unknown live is not an incident', () => {
  const push = run({ id: 9, workflow: 'CI', status: 'completed', conclusion: 'success', event: 'push', headSha: 'abc123', createdAt: ago(DEPLOY_STALE_AFTER_MS + 60_000) });
  expect(evaluateQueueWatch({ now: NOW, runs: [push], liveSha: 'abc123' }).incidents).toEqual([]);
  expect(evaluateQueueWatch({ now: NOW, runs: [push], liveSha: null }).incidents).toEqual([]);
});

function fixtureDb(priorWatch?: Record<string, unknown> | null) {
  const agent: any = { id: 'agent-paris', metadata: priorWatch ? { queue_watch: priorWatch } : {} };
  const updates: any[] = [];
  const notifications: any[] = [];
  const db = {
    from(table: string) {
      const q: any = {
        _mode: 'select',
        select() { return q; },
        eq() { return q; },
        maybeSingle: async () => ({ data: table === 'ai_agents' ? agent : null, error: null }),
        update(values: any) { q._mode = 'update'; q._values = values; return q; },
        upsert(values: any) { notifications.push(values); return Promise.resolve({ error: null }); },
        then(resolve: any) {
          if (q._mode === 'update') {
            updates.push(q._values);
            Object.assign(agent, q._values);
            return Promise.resolve(resolve({ data: null, error: null }));
          }
          return Promise.resolve(resolve({ data: [], error: null }));
        },
      };
      return q;
    },
  };
  return { db, agent, updates, notifications };
}

it('wakes only the original queued PARIS job and leaves the run intact', async () => {
  const { db, agent, notifications } = fixtureDb();
  const calls: number[] = [];
  const verdict = await recordQueueWatch(db as any, NOW, {
    listRuns: async () => [run({createdAt:ago(QUEUE_STUCK_AFTER_MS+60_000)})],
    fetchLiveSha: async () => null,
    listJobs: async () => [{id:555,status:'queued'},{id:556,status:'in_progress'},{id:557,status:'completed'}],
    wake: async jobId=>{calls.push(jobId);return {ok:true,created:true};},
  });
  expect(verdict.remedied).toEqual(['queue-stuck:1']);
  expect(calls).toEqual([555]);
  expect(notifications).toHaveLength(1);
  expect(agent.metadata.queue_watch.attempted).toEqual(['queue-stuck:1']);
});

it('capacity deferral is recorded, throttled, and never claimed as a remedy',async()=>{
  const {db,agent,notifications}=fixtureDb();let calls=0;
  const deps={
    listRuns:async()=>[run({createdAt:ago(QUEUE_STUCK_AFTER_MS+60_000)})],
    fetchLiveSha:async()=>null, listJobs:async()=>[{id:555,status:'queued'}],
    wake:async()=>{calls++;return {ok:true,created:false,reason:'runner-address-capacity'};},
  };
  expect((await recordQueueWatch(db as any,NOW,deps)).remedied).toEqual([]);
  expect(agent.metadata.queue_watch.attempted).toEqual(['queue-stuck:1']);
  expect((await recordQueueWatch(db as any,new Date(NOW.getTime()+60_000),deps)).remedied).toEqual([]);
  expect(calls).toBe(1);expect(notifications).toHaveLength(0);
});

it('never fires a new deployment or a replacement monitor from stale-run observations',async()=>{
  const {db,notifications}=fixtureDb();let acted=0;
  const verdict=await recordQueueWatch(db as any,NOW,{
    listRuns:async()=>[
      run({id:9,workflow:'CI',status:'completed',event:'push',headSha:'abc123',createdAt:ago(DEPLOY_STALE_AFTER_MS+60_000)}),
      run({id:10,workflow:'release-approved-google-web.yml',createdAt:ago(QUEUE_STUCK_AFTER_MS+60_000)}),
    ],
    fetchLiveSha:async()=> 'old999',
    listJobs:async()=>{acted++;return [];},wake:async()=>{acted++;},
  });
  expect(verdict.incidents).toHaveLength(2);
  expect(verdict.remedied).toEqual([]);
  expect(acted).toBe(0);expect(notifications).toHaveLength(0);
});

it('bounds a queue flood to two exact wakes per pass, oldest work first',async()=>{
  const {db}=fixtureDb();const calls:number[]=[];
  const verdict=await recordQueueWatch(db as any,NOW,{
    listRuns:async()=>Array.from({length:50},(_,i)=>run({id:i+1,createdAt:ago(QUEUE_STUCK_AFTER_MS+(i+1)*60_000)})),
    fetchLiveSha:async()=>null,listJobs:async id=>[{id,status:'queued'}],
    wake:async id=>{calls.push(id);return {ok:true,created:true};},
  });
  expect(calls).toEqual([50,49]);expect(verdict.remedied).toEqual(['queue-stuck:50','queue-stuck:49']);
});

it('a failed wake is not reported as success and does not prevent the next queued job',async()=>{
  const {db,notifications}=fixtureDb();const calls:number[]=[];
  const verdict=await recordQueueWatch(db as any,NOW,{
    listRuns:async()=>[1,2].map(id=>run({id,createdAt:ago(QUEUE_STUCK_AFTER_MS+id*60_000)})),
    fetchLiveSha:async()=>null,listJobs:async id=>[{id,status:'queued'}],
    wake:async id=>{calls.push(id);if(id===2)throw Error('fixture failed');return {ok:true,created:true};},
  });
  expect(calls).toEqual([2,1]);expect(verdict.remedied).toEqual(['queue-stuck:1']);
  expect(notifications).toHaveLength(1);
});
