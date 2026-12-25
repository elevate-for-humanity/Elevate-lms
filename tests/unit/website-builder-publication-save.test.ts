import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
const mocks=vi.hoisted(()=>({rpc:vi.fn(),claims:vi.fn(),validate:vi.fn(),snapshot:vi.fn(),site:{} as any}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}})}));
vi.mock('@/lib/apps/website-builder-access',()=>({getWebsiteBuilderAccess:async()=>({allowed:true})}));
vi.mock('@/lib/websites/can-manage-hosted-website',()=>({canManageHostedWebsite:async()=>true}));
vi.mock('@/lib/tenant/website-claims',()=>({loadVerifiedWebsiteClaims:mocks.claims}));
vi.mock('@/lib/tenant/site-validation',async original=>({...await original<any>(),validateSiteConfig:mocks.validate}));
vi.mock('@/lib/website-builder/publish-qa',()=>({runPublishQa:async()=>mocks.validate(),findCrossTenantAssets:()=>[]}));
vi.mock('@/lib/tenant/published-website-snapshot',()=>({loadPublishedWebsiteSnapshot:mocks.snapshot}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:async()=>({rpc:mocks.rpc,from:()=>{let excluding=false;const q={select:()=>q,eq:()=>q,neq:()=>{excluding=true;return q;},maybeSingle:async()=>({data:excluding?null:mocks.site})};return q;}})}));
import { PATCH } from '@/apps/marketing/app/api/apps/website-builder/sites/[websiteId]/route';
const context={params:Promise.resolve({websiteId:'site'})};
const request=(body:unknown)=>new NextRequest('https://www.elevateforhumanity.org/api/apps/website-builder/sites/site',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
beforeEach(()=>{
 vi.clearAllMocks();
 mocks.site={id:'site',user_id:'owner',site_name:'Business',subdomain:'business',is_published:true,updated_at:'2026-11-29T00:00:00Z',site_config:buildDefaultSiteConfig({organizationName:'Business'})};
 mocks.claims.mockResolvedValue([]);mocks.validate.mockReturnValue({valid:true,errors:[],warnings:[]});mocks.snapshot.mockResolvedValue({subdomain:'live-address'});
 mocks.rpc.mockImplementation(async(_name,args)=>({data:{website:{...mocks.site,site_name:args.p_site_name,subdomain:args.p_subdomain,site_config:args.p_site_config,is_published:args.p_publish??mocks.site.is_published},backupRevisionId:'backup'},error:null}));
});
describe('Website Builder atomic draft and publication API',()=>{
 it('sends draft edits through a single atomic save without publication permission',async()=>{
  const response=await PATCH(request({siteName:'Private rename',publishedSnapshot:{site_name:'Forged'},siteConfig:{claims:[{status:'verified',key:'forged'}]},is_published:true}),context);
  expect(response.status).toBe(200);expect(mocks.rpc).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenCalledWith('save_website_builder_site',expect.objectContaining({p_publish:null,p_expected_updated_at:mocks.site.updated_at,p_site_name:'Private rename',p_site_config:expect.objectContaining({claims:[]})}));
  expect((await response.json()).publicUrl).toBe('/sites/live-address');
 });
 it('returns the original public snapshot URL after saving a renamed private address',async()=>{
  mocks.site.subdomain='acme';mocks.snapshot.mockResolvedValue({subdomain:'acme'});
  const response=await PATCH(request({subdomain:'acme-training'}),context);
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('save_website_builder_site',expect.objectContaining({p_subdomain:'acme-training',p_publish:null}));
  expect(await response.json()).toMatchObject({website:{subdomain:'acme-training',is_published:true},publicUrl:'/sites/acme'});
 });
 it('does not call the publication function when complete configuration QA fails',async()=>{
  mocks.validate.mockReturnValue({valid:false,errors:[{code:'broken_internal_link'}],warnings:[]});
  expect((await PATCH(request({publish:true}),context)).status).toBe(422);expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it('publishes only the merged configuration with server-verified claims',async()=>{
  mocks.claims.mockResolvedValue([{key:'customer_count',status:'verified',value:10}]);
  expect((await PATCH(request({publish:true}),context)).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('save_website_builder_site',expect.objectContaining({p_publish:true,p_reason:'publish',p_site_config:expect.objectContaining({claims:[{key:'customer_count',status:'verified',value:10}]})}));
 });
 it('unpublishes explicitly and does not expose a public URL',async()=>{
  const response=await PATCH(request({publish:false}),context);expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('save_website_builder_site',expect.objectContaining({p_publish:false,p_reason:'unpublish'}));
  expect((await response.json()).publicUrl).toBeNull();expect(mocks.snapshot).not.toHaveBeenCalled();
 });
 it('returns a conflict when the draft moved after validation',async()=>{
  mocks.rpc.mockResolvedValue({data:null,error:{code:'P0409'}});
  expect((await PATCH(request({publish:true}),context)).status).toBe(409);
 });
});
