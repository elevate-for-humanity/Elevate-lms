import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
const state = vi.hoisted(()=>({
  row:{} as Record<string,unknown>, push:vi.fn(), params:new URLSearchParams(), projection:'',
}));
vi.mock('next/navigation',()=>({useRouter:()=>router}));
const router={push:state.push};
vi.mock('@/hooks/useSafeSearchParams',()=>({useSafeSearchParams:()=>state.params}));
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({
  auth:{getUser:async()=>({data:{user:{id:'owner'}}})},
  from:()=>{const q={select:(s:string)=>{state.projection=s;return q;},eq:()=>q,order:()=>q,limit:()=>q,
    maybeSingle:async()=>({data:state.row,error:null})};return q;},
})}));
import Confirmed from '@/apps/lms/app/enrollment/confirmed/page';

afterEach(()=>{cleanup();vi.clearAllMocks();});
describe('confirmation routing',()=>{
  const active={id:'e',status:'active',enrollment_state:'active',access_granted_at:'2026-12-01'};
  it('routes a granted learner using the actual programs foreign key',async()=>{
    state.row=active;
    render(<Confirmed/>);
    await waitFor(()=>expect(state.push).toHaveBeenCalledWith('/lms/dashboard'));
    expect(state.projection).toContain('programs:program_id(title)');
    expect(state.projection).not.toContain('training_programs(');
  });
  it.each([{access_granted_at:null},{status:'paused'},{refunded_at:'2026-12-02'},{access_status:'revoked'}])('keeps restricted records out of the redirect %j',async fields=>{
    state.row={...active,...fields};
    render(<Confirmed/>);
    await screen.findByText(/Course access is not active/);
    expect(state.push).not.toHaveBeenCalled();
  });
});
