import { beforeEach,describe,it,expect,vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
const state=vi.hoisted(()=>({ user:{id:'payer-a',email:'payer@example.invalid'} as any, db:null as any, proof:null as any, invoice:vi.fn() }));
vi.mock('@/lib/api/withRateLimit',()=>({applyRateLimit:vi.fn(async()=>null)}));
vi.mock('@/lib/intake/public-request',()=>({requireUser:vi.fn(async()=>state.user?{user:state.user}:{user:null,response:NextResponse.json({error:'Sign in'},{status:401})})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:vi.fn(async()=>state.db)}));
vi.mock('@/lib/billing/providers/quickbooks',()=>({createQuickBooksBillingProvider:()=>({createManualInvoice:state.invoice})}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
import { POST } from '../../apps/marketing/app/api/testing/checkout/route';
import { examSelectionIds } from '@/lib/testing/verified-exam-checkout';
const first='00000000-0000-4000-8000-000000000001',second='00000000-0000-4000-8000-000000000002';
function fixture(){const query:any={select:()=>query,eq:()=>query,in:()=>query,gte:()=>query,maybeSingle:async()=>({data:null}),single:async()=>({data:{id:'invoice-fixture'}})};
const slot:any={...query,select:()=>slot,eq:()=>slot,in:()=>slot,gte:()=>slot,maybeSingle:async()=>({data:{id:'slot-fixture',exam_type:'certiport',start_time:'2027-02-01T15:00:00Z',booked_count:0,capacity:100,is_cancelled:false}})};
return {from:vi.fn((table:string)=>table==='testing_slots'?slot:query),rpc:vi.fn(async()=>state.proof)};}
function request(patch:any={}){return new NextRequest('https://example.invalid/api/testing/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({selectionIds:[first],examType:'certiport',examName:'Intuit Certified Bookkeeping Professional',participantCount:1,slotId:'slot-fixture',email:'payer@example.invalid',name:'Fixture Payer',requestId:first,...patch})});}
beforeEach(()=>{vi.clearAllMocks();state.user={id:'payer-a',email:'payer@example.invalid'};state.proof={data:{provider:'certiport',exam_name:'Intuit Certified Bookkeeping Professional',exam_code:'ICBP',amount_cents:7600,total_cents:7600,participant_count:1,selection_ids:[first]}};state.db=fixture();state.invoice.mockResolvedValue({paymentUrl:'https://example.invalid/nonbillable-invoice'});});
describe('every testing purchase uses verified per-participant exam authority',()=>{
 it('requires an authenticated payer before any billing',async()=>{state.user=null;expect((await POST(request())).status).toBe(401);expect(state.invoice).not.toHaveBeenCalled();});
 it.each([{ids:[]},{ids:[first,first]},{ids:['not-a-selection']}])('rejects missing/duplicate/invalid proof $ids',async ({ids})=>{expect((await POST(request({selectionIds:ids}))).status).toBe(422);expect(state.invoice).not.toHaveBeenCalled();});
 it('rejects unsupported exam even when the client supplies a compatible voucher-family label',async()=>{expect((await POST(request({examName:'Entrepreneurship & Small Business (ESB)'}))).status).toBe(422);expect(state.invoice).not.toHaveBeenCalled();});
 it('rejects enrollment revocation or an unavailable product before purchase',async()=>{state.proof={error:{code:'P0001'}};expect((await POST(request())).status).toBe(422);expect(state.invoice).not.toHaveBeenCalled();});
 it('rejects a mismatched payer email and unrequested extras',async()=>{expect((await POST(request({email:'other@example.invalid'}))).status).toBe(422);expect((await POST(request({addOn:true}))).status).toBe(422);expect(state.invoice).not.toHaveBeenCalled();});
 it('rejects a malformed database quote or roster count',async()=>{state.proof.data.total_cents=7601;expect((await POST(request())).status).toBe(422);expect(state.invoice).not.toHaveBeenCalled();});
 it('uses the verified product amount and selection IDs, ignoring a client price',async()=>{expect((await POST(request({amountCents:1}))).status).toBe(200);expect(state.invoice).toHaveBeenCalledWith(expect.objectContaining({customer:expect.objectContaining({externalKey:'user:payer-a'}),lines:[expect.objectContaining({unitAmountCents:7600,quantity:1})],fulfillment:expect.objectContaining({payload:expect.objectContaining({selection_ids:[first],payer_id:'payer-a',exam_name:'Intuit Certified Bookkeeping Professional'})})}));});
 it('requires each group participant proof and uses the verified quantity',async()=>{state.proof.data={...state.proof.data,total_cents:15200,participant_count:2,selection_ids:[first,second]};expect((await POST(request({selectionIds:[first,second],participantCount:3}))).status).toBe(422);expect(state.invoice).not.toHaveBeenCalled();expect((await POST(request({selectionIds:[first,second],participantCount:2}))).status).toBe(200);expect(state.invoice).toHaveBeenCalledWith(expect.objectContaining({lines:[expect.objectContaining({quantity:2,unitAmountCents:7600})]}));});
 it('normalizes UUID case for duplicate prevention',()=>{expect(examSelectionIds([first,first.toUpperCase()])).toBeNull();});
});
