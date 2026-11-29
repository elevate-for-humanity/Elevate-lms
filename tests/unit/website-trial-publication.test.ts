import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({admin:vi.fn(),validate:vi.fn(),snapshot:vi.fn(),rpc:vi.fn(),existing:null as any,insert:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mocks.admin}));
vi.mock('@/lib/tenant/site-validation',()=>({validateSiteConfig:mocks.validate}));
vi.mock('@/lib/tenant/published-website-snapshot',()=>({loadPublishedWebsiteSnapshot:mocks.snapshot}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
import { provisionTrialWebsite } from '@/lib/tenant/provision-trial-website';
const params={organizationId:'organization',organizationName:'Business',subdomain:'business',contactEmail:'owner@example.com'};
beforeEach(()=>{
 vi.clearAllMocks();mocks.existing=null;mocks.validate.mockReturnValue({valid:true,errors:[],warnings:[]});mocks.snapshot.mockResolvedValue(null);
 mocks.rpc.mockResolvedValue({data:{website:{id:'site',is_published:true}},error:null});
 mocks.admin.mockResolvedValue({rpc:mocks.rpc,from:()=>{
  let inserting=false;
  const q={select:()=>q,eq:()=>q,insert:(payload:unknown)=>{mocks.insert(payload);inserting=true;return q;},maybeSingle:async()=>({data:inserting?{id:'site',user_id:null,updated_at:'2026-11-29T00:00:00Z'}:mocks.existing,error:null})};return q;
 }});
});
describe('trial provisioning publication boundary',()=>{
 it('validates before inserting and publishes only through the atomic service function',async()=>{
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:true,websiteId:'site'});
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({is_published:false}));
  expect(mocks.rpc).toHaveBeenCalledWith('save_website_builder_site',expect.objectContaining({p_publish:true,p_reason:'provision',p_actor_id:null,p_expected_updated_at:'2026-11-29T00:00:00Z'}));
 });
 it('does not claim an active/public website when generated content fails QA',async()=>{
  mocks.validate.mockReturnValue({valid:false,errors:[{code:'missing_content'}]});
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});
  expect(mocks.insert).not.toHaveBeenCalled();expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it('leaves a newly created draft retryable when atomic publication fails',async()=>{
  mocks.rpc.mockResolvedValue({data:null,error:{code:'P0409'}});
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({is_published:false}));
 });
 it('preserves the existing published snapshot and owner draft on idempotent retry',async()=>{
  mocks.existing={id:'site',user_id:'owner',is_published:true};mocks.snapshot.mockResolvedValue({subdomain:'original-address'});
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:true,publicUrl:expect.stringContaining('original-address')});
  expect(mocks.insert).not.toHaveBeenCalled();expect(mocks.rpc).not.toHaveBeenCalled();expect(mocks.validate).not.toHaveBeenCalled();
 });
 it('does not resurrect an explicit unpublish during a provisioning retry',async()=>{
  mocks.existing={id:'site',user_id:'owner',is_published:false};mocks.snapshot.mockResolvedValue({subdomain:'original-address'});
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it('does not overwrite an owned private draft during a provisioning retry',async()=>{
  mocks.existing={id:'site',user_id:'owner',is_published:false};
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});expect(mocks.rpc).not.toHaveBeenCalled();
 });
});
