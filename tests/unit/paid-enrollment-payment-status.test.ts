// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ENCHANTED_HEARTS } from '@/lib/partners/enchanted-hearts';
import { APPROVED_LEARNER_DASHBOARD_URL } from '@/lib/enrollment/paid-admission-response';
const state = vi.hoisted(() => ({
  user: {id:'learner-1'} as {id:string}|null,
  invoices: [] as any[],
  filters: [] as [string,string][],
  verify: vi.fn(), refresh: vi.fn(),
}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({})}));
vi.mock('@/lib/auth/resolve-session',()=>({getVerifiedUser:async()=>({status:'authenticated',user:state.user})}));
vi.mock('@/lib/api/withRateLimit',()=>({applyRateLimit:async()=>null}));
vi.mock('@/lib/billing/verify-program-payment',()=>({refreshOwnedProgramPayment:state.refresh}));
vi.mock('@/lib/enrollment/paid-application',()=>({verifyPaidApplication:state.verify}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({
  from(table:string){
    if(table!=='billing_invoices') throw Error('unexpected data read');
    const q:any={select:()=>q,eq:(name:string,value:string)=>{state.filters.push([name,value]);return q;},in:()=>q,order:()=>q,
      limit:async()=>({data:state.invoices.filter(invoice=>state.filters.every(([key,value])=>key==='fulfillment_payload->>program_slug'?invoice.fulfillment_payload.program_slug===value:invoice[key]===value)),error:null})};
    return q;
  },
})}));
import { GET } from '@/apps/marketing/app/api/programs/enroll/payment-status/route';
const invoice={id:'invoice-1',status:'paid',customer_external_key:'user:learner-1',fulfillment_type:'program_enrollment',
  fulfillment_payload:{student_id:'learner-1',enrollment_id:'enrollment-1',program_id:'program-1',program_slug:'hvac',full_application_required:true}};
const enrollment={id:'enrollment-1',student_id:'learner-1',program_id:'program-1',funding_source:'self_pay',status:'active',payment_status:'paid',
 payment_reference:'invoice-1',paused_at:null,revoked_at:null,cancelled_at:null,suspended_at:null,refunded_at:null,access_status:'active',
 access_granted_at:'2026-12-25T18:00:00Z',self_pay_application_verified_at:'2026-12-25T18:00:00Z',next_required_action:'FULL_APPLICATION'};
const evidence={user:{id:'learner-1'},program:{id:'program-1'},invoice,enrollment};
const call = async (slug='hvac')=>GET(new NextRequest('https://www.elevateforhumanity.org/api/programs/enroll/payment-status?program='+slug));
beforeEach(()=>{
  vi.clearAllMocks(); state.user={id:'learner-1'}; state.filters=[];state.invoices=[structuredClone(invoice)];
  state.verify.mockResolvedValue(evidence);state.refresh.mockResolvedValue(undefined);
});
describe('owned self-pay payment-status API',()=>{
 it('reports the existing active learner dashboard separately from the unfinished application',async()=>{
  const response=await call();expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({paid:true,school_registration:false,dashboard_url:APPROVED_LEARNER_DASHBOARD_URL,application_required:true});
  expect(state.filters).toContainEqual(['customer_external_key','user:learner-1']);
  expect(state.verify).toHaveBeenCalledWith('hvac','invoice-1');
 });
 it('does not advertise LMS access for a pending or held paid enrollment',async()=>{
  state.verify.mockResolvedValue({...evidence,enrollment:{...enrollment,paused_at:'2026-12-25T18:10:00Z'}});
  expect(await (await call()).json()).toMatchObject({paid:true,dashboard_url:null,application_required:true});
 });
 it('does not inspect another learner’s invoice or offer access for an unverified invoice',async()=>{
  state.invoices=[{...invoice,customer_external_key:'user:other'}];
  expect(await (await call()).json()).toEqual({paid:false});expect(state.refresh).not.toHaveBeenCalled();expect(state.verify).not.toHaveBeenCalled();
  state.filters=[];state.invoices=[{...invoice,status:'open'}];state.verify.mockResolvedValue(null);
  expect(await (await call()).json()).toEqual({paid:false});
 });
 it('keeps partner-school registration on its own path even with a paid order',async()=>{
  const school=ENCHANTED_HEARTS.programs[0];
  const schoolInvoice={...invoice,fulfillment_payload:{...invoice.fulfillment_payload,program_slug:school.slug,program_id:school.programId,
    program_holder_id:ENCHANTED_HEARTS.programHolderId,amount_cents:school.retailPriceCents}};
  state.invoices=[schoolInvoice];
  state.verify.mockResolvedValue({...evidence,invoice:schoolInvoice,program:{id:school.programId},enrollment:{...enrollment,program_id:school.programId}});
  expect(await (await call(school.slug)).json()).toMatchObject({paid:true,school_registration:true,dashboard_url:null,application_required:true});
 });
});
