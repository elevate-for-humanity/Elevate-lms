import {afterEach,expect,it,vi} from 'vitest';
import {customerCandidateEnabled} from '@/lib/invicta/customer-candidate-feature';

afterEach(()=>vi.unstubAllEnvs());

it('admits ordinary customer identities without QA membership when enabled',()=>{
 vi.stubEnv('INVICTA_CUSTOMER_CANDIDATE_ENABLED','true');
 vi.stubEnv('INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS','00000000-0000-4000-8000-000000000001');
 expect(customerCandidateEnabled('00000000-0000-4000-8000-000000000002')).toBe(true);
 vi.stubEnv('INVICTA_CUSTOMER_CANDIDATE_QA_OWNERS','');
 expect(customerCandidateEnabled('00000000-0000-4000-8000-000000000003')).toBe(true);
});

it.each(['false','','TRUE','true'])('ignores the retired safety-switch flag value %s (removed on owner order, Dec 27, 2026)',flag=>{
 vi.stubEnv('INVICTA_CUSTOMER_CANDIDATE_ENABLED',flag);
 expect(customerCandidateEnabled('00000000-0000-4000-8000-000000000002')).toBe(true);
});

it.each(['','customer','------------------------------------','00000000-0000-4000-8000-00000000000z'])('rejects malformed identity %s',owner=>{
 vi.stubEnv('INVICTA_CUSTOMER_CANDIDATE_ENABLED','true');
 expect(customerCandidateEnabled(owner)).toBe(false);
});
