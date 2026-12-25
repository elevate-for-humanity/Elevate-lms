// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { APPROVED_LEARNER_DASHBOARD_URL } from '@/lib/enrollment/paid-admission-response';
const fixture = vi.hoisted(()=>({
  push:vi.fn(), access:{paid:true,dashboard_url:'',school_registration:false,application_required:true,application_url:'/apply/student/form?program=hvac&billing_invoice_id=invoice-1'},
}));
vi.mock('next/navigation',()=>({useParams:()=>({programId:'hvac'}),useRouter:()=>({push:fixture.push})}));
vi.mock('@/components/ui/Breadcrumbs',()=>({Breadcrumbs:()=>null}));
vi.mock('@/components/programs/ProgramDepositCalculator',()=>({default:()=>null}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({
  auth:{getUser:async()=>({data:{user:{id:'fictional-paid-learner',email:'learner@qa.invalid'}}})},
  from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{email:'learner@qa.invalid',full_name:'Fictional Learner'}})})})}),
  rpc:async()=>({data:{can_enroll:true},error:null}),
})}));
import EnrollPage from '@/apps/marketing/app/enroll/[programId]/page';
const program={id:'hvac-program',slug:'hvac',name:'HVAC',description:'Fictional training course',duration_weeks:6,requires_license:false,is_free:false,price:2000,total_cost:2000,funding_eligible:false};
const fetcher=vi.fn(async (url: string,init?:RequestInit)=>{
  if(url.startsWith('/api/enroll/program/')) return new Response(JSON.stringify({program}),{status:200});
  if(url.startsWith('/api/programs/enroll/payment-status')) return new Response(JSON.stringify(fixture.access),{status:200});
  throw Error('Unexpected request: '+url);
});
beforeEach(()=>{vi.clearAllMocks();fixture.access={paid:true,dashboard_url:APPROVED_LEARNER_DASHBOARD_URL,school_registration:false,application_required:true,application_url:'/apply/student/form?program=hvac&billing_invoice_id=invoice-1'};vi.stubGlobal('fetch',fetcher);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('on return to the actual enrollment page, an already-active paid learner sees dashboard first and no second checkout',async()=>{
  render(<EnrollPage />);
  const dashboard=await screen.findByRole('link',{name:'Open your dashboard'});
  expect(dashboard).toHaveAttribute('href',APPROVED_LEARNER_DASHBOARD_URL);
  expect(screen.getByRole('link',{name:'Complete your enrollment application'})).toBeTruthy();
  expect(screen.queryByText('How will you fund this program?')).toBeNull();
  expect(fixture.push).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.some(([url])=>url.includes('/checkout'))).toBe(false);
  expect(screen.queryByText(/Once payment is verified and the application is submitted/)).toBeNull();
});
it('when payment remains unverified, the actual page never offers a dashboard shortcut',async()=>{
  fixture.access={...fixture.access,paid:false,dashboard_url:''};
  render(<EnrollPage />);
  await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>url.includes('payment-status'))).toBe(true));
  expect(screen.queryByRole('link',{name:'Open your dashboard'})).toBeNull();
  expect(screen.getByText('How will you fund this program?')).toBeTruthy();
});
