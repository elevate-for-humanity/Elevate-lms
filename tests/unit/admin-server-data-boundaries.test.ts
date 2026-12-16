import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const state = vi.hoisted(() => ({
  authError: null as Error | null,
  queryError: null as { message: string } | null,
  responses: [] as Array<{data: unknown; error: unknown; count?: number}>,
  events: [] as string[],
  queries: [] as Array<{ table: string; steps: Array<[string, ...unknown[]]> }>,
  apiError: null as unknown,
  roles: ['admin'],
}));
function db() {
  return { from: (table: string) => {
    state.events.push(`query:${table}`);
    const query = { table, steps: [] as Array<[string, ...unknown[]]> };
    state.queries.push(query);
    const builder: Record<string, unknown> = {};
    for (const method of ['select','order','eq','in','limit','maybeSingle','update','gte']) {
      builder[method] = (...args: unknown[]) => { query.steps.push([method, ...args]); return builder; };
    }
    builder.then = (resolve: (result: unknown) => unknown) => Promise.resolve(resolve(state.responses.shift() ?? {data:[],count:0,error:state.queryError}));
    return builder;
  }};
}
vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn(async () => {
  state.events.push('authorize');
  if (state.authError) throw state.authError;
  return { user: {id:'admin'}, effectiveRoles: state.roles, profile:{role:state.roles[0]} };
}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn(async () => {state.events.push('server-client'); return db();}) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => {state.events.push('session-client'); return db();}) }));
vi.mock('@/lib/admin/authorized-data-client', () => ({getAuthorizedAdminDataClient: vi.fn(async () => {state.events.push('authorized-client'); return db();})}));
vi.mock('@/lib/admin/guards', () => ({apiRequireRoles: vi.fn(async () => {state.events.push('authorize');return {effectiveRoles:state.roles,error:state.apiError};})}));
vi.mock('@/lib/account/organization-context',()=>({getAccountOrganizationId:vi.fn(async()=>null)}));
vi.mock('@/components/admin/LearningBarrierAnalyzer',()=>({LearningBarrierAnalyzer:()=>null}));
vi.mock('@/lib/admin/audit-log',()=>({logAdminAudit:vi.fn(async()=>{state.events.push('audit');}),AdminAction:{HOURS_TRANSFER_PROCESSED:'hours'}}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));

const pageCases = [
  ['delegates', () => import('@/apps/admin/app/delegates/page')],
  ['partner-enrollments', () => import('@/apps/admin/app/partner-enrollments/page')],
  ['wotc', () => import('@/apps/admin/app/wotc/page')],
  ['barriers', () => import('@/apps/admin/app/barriers/page')],
  ['api-keys', () => import('@/apps/admin/app/api-keys/page')],
  ['licenses', () => import('@/apps/admin/app/licenses/page')],
  ['marketplace', () => import('@/apps/admin/app/marketplace/page')],
  ['marketplace products', () => import('@/apps/admin/app/marketplace/products/page')],
  ['marketplace creators', () => import('@/apps/admin/app/marketplace/creators/page')],
  ['marketplace payouts', () => import('@/apps/admin/app/marketplace/payouts/page')],
  ['system jobs', () => import('@/apps/admin/app/system/jobs/page')],
  ['learning paths', () => import('@/apps/admin/app/learning-paths/page')],
  ['waitlist', () => import('@/apps/admin/app/waitlist/page')],
  ['transfer hours', () => import('@/apps/admin/app/transfer-hours/page')],
  ['program holder verification', () => import('@/apps/admin/app/program-holders/verification/page')],
  ['google classroom', () => import('@/apps/admin/app/integrations/google-classroom/page')],
] as const;

beforeEach(()=>{
  state.authError=null;state.queryError=null;state.responses=[];state.events=[];state.queries=[];state.apiError=null;state.roles=['admin'];vi.clearAllMocks();
});

describe.each(pageCases)('%s protected reads', (_name, load) => {
  it('authorizes before opening a data client or querying records', async()=>{
    state.authError = new Error('Forbidden');
    const page = (await load()).default;
    await expect(page()).rejects.toThrow('Forbidden');
    expect(state.events).toEqual(['authorize']);
  });
  it('does not convert a failed query into empty records or zero counts',async()=>{
    state.queryError={message:'permission denied'};
    const page=(await load()).default;
    await expect(page()).rejects.toThrow(/could not load/);
    expect(state.events[0]).toBe('authorize');
    expect(state.events).not.toContain('session-client');
  });
});

it('contract listing enforces authorization before reading private server records',async()=>{
  const {GET}=await import('@/apps/admin/app/api/admin/contracts/route');
  state.apiError=NextResponse.json({error:'Forbidden'},{status:403});
  const response=await GET(new NextRequest('https://admin.elevateforhumanity.org/api/admin/contracts'));
  expect(response.status).toBe(403);expect(state.events).toEqual(['authorize']);
});
it('contract listing uses server data for admins and retains staff RLS',async()=>{
  const {GET}=await import('@/apps/admin/app/api/admin/contracts/route');
  let response=await GET(new NextRequest('https://admin.elevateforhumanity.org/api/admin/contracts'));
  expect(response.status).toBe(200);expect(state.events).toContain('server-client');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  state.events=[];state.roles=['staff'];state.queryError={message:'permission denied'};
  response=await GET(new NextRequest('https://admin.elevateforhumanity.org/api/admin/contracts'));
  expect(response.status).toBe(503);expect(state.events).toContain('session-client');expect(state.events).not.toContain('server-client');
});

it('transfer approval targets the same request table and uses schema-correct reviewer fields with compare-and-set',async()=>{
  const {approveTransferHours}=await import('@/apps/admin/app/transfer-hours/actions');
  state.responses=[{data:{id:'request',status:'pending',hours_requested:40},error:null},{data:[{id:'request'}],error:null}];
  await approveTransferHours('request',20,'Verified transcript');
  expect(state.queries.map(q=>q.table)).toEqual(['transfer_hour_requests','transfer_hour_requests']);
  expect(state.queries[1].steps).toContainEqual(['eq','status','pending']);
  const update=state.queries[1].steps.find(s=>s[0]==='update')?.[1];
  expect(update).toMatchObject({status:'approved',hours_approved:20,reviewer_id:'admin',reviewer_notes:'Verified transcript'});
  expect(update).not.toHaveProperty('reviewed_by');expect(state.events).toContain('audit');
});
it.each([NaN, Infinity, -1, 0])('rejects invalid approved hours %s without querying or writing',async(hours)=>{
  const {approveTransferHours}=await import('@/apps/admin/app/transfer-hours/actions');
  await expect(approveTransferHours('request',hours)).rejects.toThrow('positive finite');
  expect(state.queries).toHaveLength(0);expect(state.events).not.toContain('audit');
});
it('cannot overwrite a concurrently reviewed request or audit it as successful',async()=>{
  const {denyTransferHours}=await import('@/apps/admin/app/transfer-hours/actions');
  state.responses=[{data:{id:'request',status:'pending',hours_requested:40},error:null},{data:[],error:null}];
  await expect(denyTransferHours('request','Not supported')).rejects.toThrow('changed');
  expect(state.events).not.toContain('audit');
});
it('cannot approve more than requested',async()=>{
  const {approveTransferHours}=await import('@/apps/admin/app/transfer-hours/actions');
  state.responses=[{data:{id:'request',status:'pending',hours_requested:40},error:null}];
  await expect(approveTransferHours('request',41)).rejects.toThrow('exceed');
  expect(state.queries).toHaveLength(1);
});

it('marketplace payout count comes from unpaid earnings at payout threshold, not pending creator approvals',async()=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  const Page=(await import('@/apps/admin/app/marketplace/page')).default;
  state.responses=[{data:null,count:3,error:null},{data:null,count:6,error:null},{data:[
    {id:'eligible',sales:[{paid_out:false,creator_earnings_cents:5000}]},
    {id:'below',sales:[{paid_out:false,creator_earnings_cents:4999}]},
    {id:'paid',sales:[{paid_out:true,creator_earnings_cents:9000}]},
  ],error:null}];
  const html=renderToStaticMarkup(await Page());
  expect(html).toMatch(/Payouts<\/h2><span[^>]*>1<\/span>/);
  expect(state.queries[2].steps).toContainEqual(['eq','status','approved']);
});
it('partner enrollment displays the recorded progress_percent value',async()=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  const Page=(await import('@/apps/admin/app/partner-enrollments/page')).default;
  state.responses=[{data:[{id:'enrollment',progress_percent:75,student:{full_name:'Learner'},course:{course_name:'Course'},status:'active'}],count:1,error:null}];
  const html=renderToStaticMarkup(await Page());
  expect(html).toContain('75%');
});

it('license details read the selected real record after authorization and exclude secret keys',async()=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  const Page=(await import('@/apps/admin/app/licenses/[id]/page')).default;
  state.responses=[{data:{id:'license-a',company_name:'Real Organization',status:'suspended',tier:'standard'},error:null}];
  const html=renderToStaticMarkup(await Page({params:Promise.resolve({id:'license-a'})}));
  expect(html).toContain('Real Organization');expect(html).toContain('suspended');
  expect(state.queries[0].steps).toContainEqual(['eq','id','license-a']);
  const projection=String(state.queries[0].steps.find(s=>s[0]==='select')?.[1]);
  expect(projection).not.toContain('license_key');expect(projection).not.toContain('provider_subscription_id');
});
it.each(['delegates','barriers'] as const)('%s presents its connected record mutation as working',async(name)=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  const Page=(name === 'delegates' ? await import('@/apps/admin/app/delegates/page') : await import('@/apps/admin/app/barriers/page')).default;
  const html=renderToStaticMarkup(await Page());
  // Shell-actions route implements delegate-add/remove and barrier-create
  // (admin-gated, audit-logged), so the buttons are enabled, not disabled shells.
  expect(html).not.toContain('disabled=""');
  expect(html).toContain(name === 'delegates' ? 'Add Delegate' : 'Add Barrier');
});
