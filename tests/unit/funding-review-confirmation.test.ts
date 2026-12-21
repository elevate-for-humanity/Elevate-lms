// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({flags:vi.fn(),changed:null as any}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'admin'}}})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{role:'admin'},error:null})})})})})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:vi.fn(async()=>({from:(table:string)=>{
 if(table==='payment_integrity_flags'){state.flags();throw new Error('Unconfirmed changes must not resolve flags');}
 const q:any={select:()=>q,eq:()=>q,update:()=>q,maybeSingle:async()=>({data:state.changed,error:null})};return q;
}}))}));
import {verifyFunding,rejectFunding} from '@/apps/admin/app/funding-verification/actions';
import { requireAdminClient } from '@/lib/supabase/admin';
beforeEach(()=>{vi.clearAllMocks();state.changed=null;});
it('does not clear compliance flags when verification affected no enrollment',async()=>{
 await expect(verifyFunding('saved-enrollment')).rejects.toThrow('Enrollment state changed');expect(state.flags).not.toHaveBeenCalled();
});
it('does not clear compliance flags when rejection affected no enrollment',async()=>{
 await expect(rejectFunding('saved-enrollment','Reviewed reason')).rejects.toThrow('Enrollment state changed');expect(state.flags).not.toHaveBeenCalled();
});

it.each(['paused_at', 'cancelled_at', 'refunded_at', 'revoked_at', 'suspended_at'])(
  'preserves the access restriction for a funding review with %s', async (field) => {
    state.changed = {
      enrollment_state: 'pending_funding_verification', funding_source: 'wioa',
      [field]: '2026-12-13T00:00:00Z',
    };
    await expect(verifyFunding('held')).rejects.toThrow('ineligible');
    expect(state.flags).not.toHaveBeenCalled();
  },
);

it('activates a pending WorkOne enrollment in one guarded staff decision', async () => {
  const current = {
    enrollment_state: 'pending_funding_verification', status: 'active',
    funding_source: 'wioa', updated_at: '2026-12-13T00:00:00Z',
  };
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValueOnce({ data: current })
      .mockResolvedValueOnce({ data: { id: 'enrollment' } }),
  };
  const flags = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn() };
  const audit = { insert: vi.fn() };
  vi.mocked(requireAdminClient).mockResolvedValueOnce({
    from: (table: string) => ({ program_enrollments: query, payment_integrity_flags: flags, audit_logs: audit })[table],
  } as never);
  await verifyFunding('enrollment');
  expect(query.update).toHaveBeenCalledTimes(1);
  expect(query.eq).toHaveBeenCalledWith('updated_at', current.updated_at);
  expect(query.eq).toHaveBeenCalledWith('enrollment_state', current.enrollment_state);
  expect(query.update).toHaveBeenCalledWith(expect.objectContaining({
    funding_verified: true, approved_by: 'admin', access_status: 'active',
    enrollment_state: 'active', access_granted_at: expect.any(String),
  }));
  expect(audit.insert).toHaveBeenCalledWith(expect.objectContaining({
    metadata: expect.objectContaining({ access_granted: true }),
  }));
});
