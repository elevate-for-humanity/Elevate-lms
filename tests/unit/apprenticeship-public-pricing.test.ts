import {beforeEach,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {programInstallmentTerms} from '@/lib/programs/installment-terms';
const fixture=vi.hoisted(()=>({row:{title:'Nail Technician Apprenticeship',price:6000,tuition:6000,total_cost:6000,enrollment_state:'open'} as {title:string;price:number;tuition:number;total_cost:number;enrollment_state?:string},error:null as {message:string}|null,missing:false,tables:[] as string[]}));
vi.mock('@/lib/api/withRateLimit',()=>({applyRateLimit:async()=>null}));
vi.mock('@/lib/supabase/public',()=>({createPublicClient:()=>({from:(table:string)=>{fixture.tables.push(table);const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:fixture.missing?null:fixture.row,error:fixture.error})};return query;}})}));
vi.mock('@/data/programs/index',()=>({getStaticProgram:(slug:string)=>({slug,title:'Static QA',selfPayCost:'$6,000',durationWeeks:12})}));
import {GET} from '@/apps/marketing/app/api/programs/pricing/route';
describe('apprenticeship public price authority',()=>{
 beforeEach(()=>{fixture.tables=[];fixture.error=null;fixture.missing=false;fixture.row={title:'Nail Technician Apprenticeship',price:6000,tuition:6000,total_cost:6000,enrollment_state:'open'};});
 it('uses the same program price as invoice checkout instead of a legacy pricing table',async()=>{
   const result=await GET(new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug=nail-technician-apprenticeship'));
   const data=await result.json();
   expect(data.tuition_cents).toBe(600000);
   expect(data.deposit_default_cents).toBe(60000);
   expect(data.payment_frequency).toBe('weekly');
   expect(data.payment_weeks).toBe(54);
   expect(fixture.tables).toEqual(['programs']);
 });
 it.each(['cosmetology-apprenticeship','esthetician-apprenticeship','nail-technician-apprenticeship'])('publishes 54 weekly invoices after the canonical deposit for %s',async slug=>{
   const response=await GET(new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug='+slug));
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({source:'programs',tuition_cents:600000,deposit_default_cents:60000,deposit_min_cents:60000,payment_frequency:'weekly',payment_weeks:54});
 });
 it('publishes the barber $600 deposit and 29-week schedule used by checkout',async()=>{
   fixture.row={title:'Barber Apprenticeship',price:4980,tuition:4980,total_cost:4980};
   const result=await GET(new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug=barber-apprenticeship'));
   expect(await result.json()).toMatchObject({tuition_cents:498000,deposit_default_cents:60000,payment_frequency:'weekly',payment_weeks:29});
 });
});

it('quotes the same HVAC tuition and deposit as checkout', async () => {
  fixture.row = { title: 'HVAC Technician', price: 5000, tuition: 4995, total_cost: 4995 };
  fixture.tables = [];
  const response = await GET(new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug=hvac-technician'));
  const checkout = programInstallmentTerms('hvac-technician', 500000);
  expect(await response.json()).toMatchObject({
    source: 'programs',
    tuition_cents: 500000,
    deposit_default_cents: checkout.downPaymentCents,
    deposit_min_cents: 125000,
    payment_frequency: checkout.cadence,
  });
  expect(fixture.tables).toEqual(['programs']);
});

describe('authoritative apprenticeship and HVAC quote availability',()=>{
 const request=(slug:string)=>new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug='+slug);
 beforeEach(()=>{fixture.tables=[];fixture.error=null;fixture.missing=false;fixture.row={title:'QA',price:6000,tuition:6000,total_cost:6000,enrollment_state:'open'};});
 it.each(['barber-apprenticeship','cosmetology-apprenticeship','esthetician-apprenticeship','nail-technician-apprenticeship'])('confirms the canonical $600 deposit for %s',async slug=>{
   const price=slug==='barber-apprenticeship'?4980:6000;
   fixture.row={title:'QA',price,tuition:price,total_cost:price,enrollment_state:'open'};
   expect(await (await GET(request(slug))).json()).toMatchObject({source:'programs',tuition_cents:price*100,deposit_default_cents:60000,deposit_min_cents:60000});
 });
 it.each(['nail-technician-apprenticeship','hvac-technician'])('does not quote closed %s even with a static price',async slug=>{
   fixture.row.enrollment_state='closed';
   expect((await GET(request(slug))).status).toBe(404);
 });
 it.each(['nail-technician-apprenticeship','hvac-technician'])('does not substitute a static estimate for explicitly unpriced %s',async slug=>{
   fixture.row.price=0;
   expect((await GET(request(slug))).status).toBe(404);
 });
 it('rejects a catalog tuition outside the safe integer cents range',async()=>{
   fixture.row.price=Number.MAX_SAFE_INTEGER;
   expect((await GET(request('nail-technician-apprenticeship'))).status).toBe(404);
 });
 it('retains a clearly labeled static estimate on a genuine catalog error',async()=>{
   fixture.error={message:'isolated QA lookup error'};
   expect(await (await GET(request('nail-technician-apprenticeship'))).json()).toMatchObject({source:'static-program',deposit_default_cents:60000});
 });
 it.each(['barber-apprenticeship','cosmetology-apprenticeship','esthetician-apprenticeship','nail-technician-apprenticeship','hvac-technician'])('rejects an authoritative missing or inactive %s instead of quoting static tuition',async slug=>{
   fixture.missing=true;
   expect((await GET(request(slug))).status).toBe(404);
 });
 it.each(['nail-technician-apprenticeship','hvac-technician'])('allows only a labeled estimate when missing %s accompanies a real database error',async slug=>{
   fixture.missing=true;
   fixture.error={message:'isolated lookup failure'};
   const response=await GET(request(slug));
   expect(response.status).toBe(200);
   expect(await response.json()).toMatchObject({source:'static-program'});
 });
 it('caps the apprenticeship deposit to low tuition',async()=>{
   fixture.row.price=250;
   expect(await (await GET(request('nail-technician-apprenticeship'))).json()).toMatchObject({source:'programs',tuition_cents:25000,deposit_default_cents:25000});
 });
});
