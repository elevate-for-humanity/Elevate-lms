import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({
  paymentUrl: 'https://paypal.example/approve', stored: [] as any[], products: [] as any[], prior: null as any, invoices: [] as any[], inserted: [] as any[],
}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'buyer',email:'buyer@example.test'}}})}})}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
vi.mock('@/lib/store/paypal-checkout',()=>({createPayPalStoreOrder:async(input:any)=>{
  // Mirror the production seam: lib/store/paypal-checkout.ts sends the
  // PayPal request id as input.idempotencyKey, defaulting to
  // `store-order:${storeOrderId}` — record the effective key so the
  // retry test asserts what PayPal actually receives.
  state.invoices.push({...input,idempotencyKey:input.idempotencyKey||`store-order:${input.storeOrderId}`});
  return {paypalOrderId:'ORDER-1',approveUrl:state.paymentUrl};
},isPayPalDecline:()=>false}));
vi.mock('@/lib/billing/providers/quickbooks',()=>({createQuickBooksBillingProvider:()=>({createManualInvoice:async(input:any)=>{
 state.invoices.push(input);return {paymentUrl:state.paymentUrl,providerInvoiceId:'invoice'};
}})}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({from:(table:string)=>{
 let op='read';const q:any={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,update:()=>{op='update';return q;},
 insert:(row:any)=>{op='insert';state.inserted.push(row);return q;},
 maybeSingle:async()=>({data:table==='store_orders'?state.prior:{full_name:'Test buyer'},error:null}),
 single:async()=>({data:{id:'order'},error:null}),
 then:(resolve:any)=>Promise.resolve({data:op==='update'?null:table==='cart_items'?state.stored:table==='products'?state.products:[],error:null}).then(resolve),
 };return q;
}})}));
// Every test drives the same shared mock state; reset it between tests so
// one test's prior order, catalog rows, and provider calls cannot leak
// into the next (all tests reuse the same checkoutAttemptId, so a leaked
// prior order hijacks later tests through the attempt-reuse path).
beforeEach(() => {
  state.stored = [];
  state.products = [];
  state.prior = null;
  state.invoices = [];
  state.inserted = [];
});
import { POST } from '@/apps/marketing/app/api/store/cart-checkout/route';
const product=(id:string)=>({id,slug:id,name:id,price:90,price_cents:9000,currency:'USD',type:'digital',is_active:true,requires_shipping:false,track_inventory:false});
const attempt='12345678-1234-1234-1234-123456789abc';
const request=(items:any,accept='application/json')=>new NextRequest('https://store.example.test/api/store/cart-checkout',{
 method:'POST',headers:{'Content-Type':'application/json',Accept:accept},body:JSON.stringify({items,checkoutAttemptId:attempt}),
});
it('creates full-payment PayPal checkout for the displayed cart even when an older saved cart exists',async()=>{
 state.stored=[{id:'old',quantity:1,product:product('old')}];
 // The route reloads catalog rows server-side; seed the displayed item.
 state.products=[product('current')];
 const response=await POST(request([{slug:'current',quantity:2}]));
  expect(response.status).toBe(200);expect(await response.json()).toMatchObject({checkoutUrl:'https://paypal.example/approve',provider:'paypal'});
 expect(state.invoices[0].lines).toEqual([expect.objectContaining({name:'current',quantity:2,unitAmountCents:9000})]);
});
it.each([[null],[{slug:'current',quantity:0}],[{slug:'current',quantity:1.5}],[{slug:'current'},{}],[]])('rejects malformed cart items without creating provider orders: %j',async(...items)=>{
 expect((await POST(request(items))).status).toBe(400);expect(state.invoices).toHaveLength(0);
});
it('rejects duplicate products before billing',async()=>{
 expect((await POST(request([{slug:'current'},{slug:'current'}]))).status).toBe(400);
 expect(state.invoices).toHaveLength(0);
});
it('cannot reuse a checkout attempt for a different product with the same price',async()=>{
 state.prior={id:'old-order',user_id:'buyer',total_cents:9000,items:[{product_id:'old',quantity:1,unit_price_cents:9000,type:'digital',requires_shipping:false,track_inventory:false}]};
 expect((await POST(request([{slug:'current'}]))).status).toBe(409);expect(state.invoices).toHaveLength(0);
});
it('can retry an unchanged cart with the same order and invoice idempotency key',async()=>{
 state.products=[product('current')];
 state.prior={id:'old-order',user_id:'buyer',total_cents:9000,items:[{product_id:'current',quantity:1,unit_price_cents:9000,type:'digital',requires_shipping:false,track_inventory:false}]};
 expect((await POST(request([{slug:'current'}]))).status).toBe(200);
 expect(state.inserted).toHaveLength(0);expect(state.invoices[0].idempotencyKey).toBe('store-order:old-order');
});

it.each([
  { requires_approval: true },
  { currency: 'CAD' },
  { track_inventory: true, inventory_quantity: null },
  { price_cents: 0, price: 90 },
])('applies the catalog terms before issuing a one-time invoice (%o)', async terms => {
  state.products = [{ ...product('current'), ...terms }];
  expect((await POST(request([{ slug: 'current' }]))).status).toBe(409);
  expect(state.invoices).toHaveLength(0);
  expect(state.inserted).toHaveLength(0);
});

it.each([
  { billing_type: 'subscription', recurring_interval: 'month' },
  { type: 'subscription', recurring_interval: 'year' },
])('sells subscription cart items for the first period; schedule is created on verified payment (%o)', async terms => {
  state.products = [{ ...product('current'), ...terms }];
  expect((await POST(request([{ slug: 'current' }]))).status).toBe(200);
  expect(state.invoices).toHaveLength(1);
  expect(state.inserted[0].items[0]).toMatchObject(terms);
});

it('treats a physical SKU with a stale shipping flag as shippable and verifies an address before opening an order', async () => {
  state.products = [{ ...product('current'), type: 'physical', requires_shipping: false }];
  const missing = await POST(request([{ slug: 'current' }]));
  expect(missing.status).toBe(422);
  expect(await missing.json()).toMatchObject({ needsShippingAddress: true });
  expect(state.inserted).toHaveLength(0);
  expect(state.invoices).toHaveLength(0);

  const shippingAddress = { address: '10 Example St', city: 'Indianapolis', state: 'IN', zip_code: '46204' };
  const body = { items: [{ slug: 'current' }], checkoutAttemptId: attempt, shippingAddress };
  const req = new NextRequest('https://store.example.test/api/store/cart-checkout', {
    method: 'POST', headers: { Accept: 'application/json' }, body: JSON.stringify(body),
  });
  expect((await POST(req)).status).toBe(200);
  expect(state.inserted[0].items[0]).toMatchObject({ requires_shipping: true, cart_item_id: null });
  expect(state.inserted[0].shipping_address).toEqual(shippingAddress);
});
it('saves the revision of a server-side cart item for fulfillment', async () => {
  state.stored = [{ id: 'saved-row', quantity: 1, updated_at: '2026-12-03T00:00:00Z', product: product('current') }];
  const req = new NextRequest('https://store.example.test/api/store/cart-checkout', {
    method: 'POST', headers: { Accept: 'application/json' }, body: JSON.stringify({ checkoutAttemptId: attempt }),
  });
  expect((await POST(req)).status).toBe(200);
  expect(state.inserted[0].items[0]).toMatchObject({ cart_item_id: 'saved-row', cart_item_updated_at: '2026-12-03T00:00:00Z' });
});

it.each([
  ['starter-license', 'license', '/contact?topic=platform-licensing&product=starter-license'],
  ['school-license', 'license', '/contact?topic=platform-licensing&product=school-license'],
  ['tax-toolkit', 'digital', '/contact?topic=store-delivery&product=tax-toolkit'],
  ['community-hub', 'addon', '/store/add-ons/community-hub'],
  ['sam-gov-assistant', 'digital', '/store/sam-gov-assistant'],
])('returns the dedicated path for %s before creating any invoice', async (slug, type, productUrl) => {
  state.products = [{ ...product(slug), type }];
  const response = await POST(request([{ slug }]));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ productUrl });
  expect(state.inserted).toHaveLength(0);
  expect(state.invoices).toHaveLength(0);
});
it('rejects QuickBooks invoice checkout before opening a payment session', async () => {
  const req = new NextRequest('https://store.example.test/api/store/cart-checkout', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ items: [{ slug: 'current', quantity: 1 }], checkoutAttemptId: attempt, paymentProvider: 'quickbooks' }),
  });
  expect((await POST(req)).status).toBe(400);
  expect(state.invoices).toHaveLength(0);
});
