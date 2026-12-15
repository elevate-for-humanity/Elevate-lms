// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({claims:{} as Record<string,unknown>,verify:vi.fn()}));
vi.mock('jose',()=>({createRemoteJWKSet:()=> 'isolated-jwks',jwtVerify:h.verify}));
import {readParisRepairWorkflow} from '@/lib/paris-workflow-identity';
const workflow='elevate-for-humanity/Elevate-lms/.github/workflows/paris-code-repair.yml@refs/heads/main';
beforeEach(()=>{h.claims={repository:'elevate-for-humanity/Elevate-lms',ref:'refs/heads/main',workflow_ref:workflow,
 event_name:'workflow_dispatch',run_id:'71',run_attempt:'1',sha:'a'.repeat(40)};h.verify.mockReset().mockImplementation(async()=>({payload:h.claims}));});
it('retains run, attempt and immutable SHA only from the verified repair workflow',async()=>{
 expect(await readParisRepairWorkflow('Bearer isolated-token')).toEqual({runId:71,runAttempt:1,sha:'a'.repeat(40),event:'workflow_dispatch'});
 expect(h.verify.mock.calls[0][2]).toMatchObject({issuer:'https://token.actions.githubusercontent.com',audience:'elevate-paris-code-repair',algorithms:['RS256']});
});
it.each([{repository:'fork/repo'},{ref:'refs/heads/topic'},{event_name:'pull_request'},
 {workflow_ref:workflow.replace('paris-code-repair.yml','verify-paris-production-authorization.yml')},
 {job_workflow_ref:workflow.replace('paris-code-repair.yml','unrelated.yml')},{run_id:'1.5'},{run_attempt:null},{sha:'main'}])('rejects an invalid signed execution binding %j',async change=>{
 Object.assign(h.claims,change);expect(await readParisRepairWorkflow('Bearer isolated-token')).toBeNull();
});
it('rejects absent or invalid signatures without substituting request metadata',async()=>{
 expect(await readParisRepairWorkflow(null)).toBeNull();expect(h.verify).not.toHaveBeenCalled();
 h.verify.mockRejectedValue(Error('Invalid signature'));expect(await readParisRepairWorkflow('Bearer invalid-token')).toBeNull();
});
