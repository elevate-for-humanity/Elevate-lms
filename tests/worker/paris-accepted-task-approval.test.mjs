import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {isProviderConfirmationSnapshot} from '../../lib/devstudio/own-engine/provider-confirmation.mjs';
import {evaluateCorrectiveRepairAutoApproval, PARIS_AUTO_APPROVAL_POLICY} from '../../lib/devstudio/paris-auto-approval.mjs';

const taskId = '06a8492f-9792-479a-8274-70cd9728dc44';
const owner = 'owner';
const task = () => ({
  id: taskId, user_id: owner, tenant_id: null, tool_name: 'openhands.execute',
  status: 'awaiting_approval', requires_approval: true, approval_status: 'pending',
  approval_reason: 'OwnEngine is waiting for confirmation. Elevate retains approval authority.',
  correlation_id: 'paris-repair:11111111-1111-4111-8111-111111111111:attempt:1',
  tool_input: {repository: 'elevate-for-humanity/Elevate-lms', branch: 'studio/paris-openhands-11111111-1111-4111-8111-111111111111-1'},
  tool_output: {start_task_id: 'original-start'}, trace_id: 'trace',
});
function harness(input = task()) {
  const writes = []; let dispatches = 0;
  const db = {from(table) {
    const state = {table, filters: {}, mutation: null};
    const q = {
      select() {return q;},
      eq(k,v) {state.filters[k] = v; return q;},
      update(value) {state.mutation = value; return q;},
      // Awaiting an update chain applies it: record the write exactly once.
      then(resolve, reject) {
        if (state.mutation) {
          const mutation = state.mutation;
          state.mutation = null;
          writes.push({table, mutation});
          return Promise.resolve({data: null, error: null}).then(resolve, reject);
        }
        return Promise.resolve({data: null, error: null}).then(resolve, reject);
      },
      async single() {assert.equal(table,'ai_tasks'); return {data: input};},
      async maybeSingle() {
        if (table === 'ai_approvals') {
          assert.equal(state.filters.task_id,taskId);
          assert.equal(state.filters.status,'pending');
          writes.push({table, mutation: state.mutation});
          return {data:{id:'approval'}};
        }
        assert.equal(table,'ai_tasks');
        for (const [key,value] of Object.entries(state.filters)) {
          if (key === 'status' || key === 'approval_status') assert.equal(input[key],value);
        }
        writes.push({table, mutation: state.mutation});
        return {data:{id:taskId}};
      }
    };
    return q;
  }};
  const src = readFileSync(new URL('../../lib/devstudio/os/task-runner.ts', import.meta.url), 'utf8');
  const start = src.indexOf('export async function approveTask(');
  const end = src.indexOf('export async function recoverStaleAiTasks(', start);
  assert.ok(start >= 0 && end > start);
  const code = stripTypeScriptTypes(src.slice(start,end)).replace('export async function','async function');
  const approve = new Function('isProviderConfirmationSnapshot','evaluateCorrectiveRepairAutoApproval','writeDevAuditLog','appendTaskLog','reconcileTaskProjection','runTaskExecution', code+';return approveTask;')(
    isProviderConfirmationSnapshot,
    evaluateCorrectiveRepairAutoApproval,
    async (_db,data) => writes.push({table:'audit',mutation:data}),
    async () => writes.push({table:'log'}),
    async () => writes.push({table:'projection'}),
    async () => {dispatches++; throw Error('GENERIC EXECUTOR MUST NOT RUN');}
  );
  return {approve: id => approve(db, taskId, id, {actorRoles:['admin']}), writes, dispatches:()=>dispatches};
}

test('an in-policy PARIS corrective repair is approved automatically at the former human endpoint, with the evidence recorded',async()=>{
  const h = harness();
  const outcome = await h.approve(owner);
  // No human decision and no refusal: the approval is granted by policy and
  // returned as recorded evidence. The generic executor never runs.
  assert.equal(outcome.mode,'auto_approved');
  assert.equal(outcome.autoApproval.decision,'auto_approved');
  assert.equal(outcome.autoApproval.policy,PARIS_AUTO_APPROVAL_POLICY);
  assert.equal(outcome.autoApproval.basis,'provider-confirmation-wait');
  assert.equal(outcome.autoApproval.taskId,taskId);
  assert.equal(outcome.autoApproval.correlationId,task().correlation_id);
  assert.equal(h.dispatches(),0);
  // The approval is settled on the record: the pending receipt is resolved
  // and the task's approval fields are settled, so the repair's own observe
  // path reads an approval resolved on the record — not a human's click.
  const approvalWrite = h.writes.find(w => w.table === 'ai_approvals');
  assert.equal(approvalWrite?.mutation.status,'approved');
  const taskWrite = h.writes.find(w => w.table === 'ai_tasks');
  assert.equal(taskWrite?.mutation.approval_status,'approved');
  assert.equal(taskWrite?.mutation.requires_approval,false);
  assert.equal(taskWrite?.mutation.status,'running');
  // The evidence trail: an automatic-approval audit entry carrying the
  // policy evidence, a task log line, and the projection reconcile.
  const auditWrite = h.writes.find(w => w.table === 'audit');
  assert.equal(auditWrite?.mutation.action,'task.approve.automatic');
  assert.equal(auditWrite?.mutation.metadata.autoApproval.policy,PARIS_AUTO_APPROVAL_POLICY);
  assert.ok(h.writes.some(w => w.table === 'log'));
  assert.ok(h.writes.some(w => w.table === 'projection'));
});
test('wrong owner, missing receipt and altered approval reason fail closed',async()=>{
  for(const invalid of [
    [task(),'other-owner'],
    [{...task(),tool_output:{}},owner],
    [{...task(),approval_reason:'Different approval'},owner],
    [{...task(),approval_status:'rejected'},owner],
  ]){
    const h=harness(invalid[0]);
    await assert.rejects(h.approve(invalid[1]),/OWN_ENGINE_APPROVAL_RECEIPT_OR_OWNER_MISMATCH/);
    assert.equal(h.writes.length,0);
    assert.equal(h.dispatches(),0);
  }
});

test('standalone retired-provider approvals never enter the generic approval RPC', async () => {
  const h = harness({...task(), correlation_id: null});
  await assert.rejects(h.approve(owner), /OWN_ENGINE_PROVIDER_RETIRED/);
  assert.equal(h.writes.length, 0);
  assert.equal(h.dispatches(), 0);
});
