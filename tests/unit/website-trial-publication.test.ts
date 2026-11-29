import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { validateSiteConfig } from '@/lib/tenant/site-validation';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
const mocks=vi.hoisted(()=>({admin:vi.fn(),snapshot:vi.fn(),rpc:vi.fn(),existing:null as any,insert:vi.fn(),update:vi.fn(),insertError:null as any,insertNoRow:false,linkError:null as any,linkNoRow:false,inserted:null as any}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mocks.admin}));
vi.mock('@/lib/tenant/published-website-snapshot',()=>({loadPublishedWebsiteSnapshot:mocks.snapshot}));
vi.mock('@/lib/logger',()=>({logger:{error:vi.fn()}}));
import { provisionTrialWebsite } from '@/lib/tenant/provision-trial-website';
const params={organizationId:'organization',organizationName:'Business',subdomain:'business',contactEmail:'owner@example.com',ownerUserId:'verified-owner'};
const config=()=>buildDefaultSiteConfig({organizationName:'Business'});
beforeEach(()=>{
 vi.clearAllMocks();mocks.existing=null;mocks.inserted=null;mocks.insertError=null;mocks.insertNoRow=false;mocks.linkError=null;mocks.linkNoRow=false;mocks.snapshot.mockResolvedValue(null);
 mocks.admin.mockResolvedValue({rpc:mocks.rpc,from:()=>{
  let operation='read';let values:any;
  const q:any={select:()=>q,eq:()=>q,is:()=>q,insert:(payload:any)=>{mocks.insert(payload);values=payload;operation='insert';return q;},update:(payload:any)=>{mocks.update(payload);values=payload;operation='update';return q;},maybeSingle:async()=>{
   if(operation==='insert'){mocks.inserted=mocks.insertNoRow?null:{id:'site',...values};return {data:mocks.inserted,error:mocks.insertError};}
   if(operation==='update')return {data:mocks.linkNoRow?null:{...mocks.existing,...values},error:mocks.linkError};
   return {data:mocks.existing || mocks.inserted,error:null};
  }};return q;
 }});
});
describe('private trial editor delivery and independent publication',()=>{
 it('creates an owner-linked editable default draft while its content still requires review',async()=>{
  expect(config().meta?.requiresContentReview).toBe(true);
  const result=await provisionTrialWebsite(params);
  expect(result).toMatchObject({ok:true,websiteId:'site',builderUrl:'https://www.elevateforhumanity.org/apps/website-builder/edit/site',publicUrl:null});
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({organization_id:'organization',user_id:'verified-owner',is_published:false,status:'draft'}));
  expect(mocks.rpc).not.toHaveBeenCalled();expect(mocks.snapshot).not.toHaveBeenCalled();
  expect(await canManageHostedWebsite(await mocks.admin(),'site','verified-owner')).toBe(true);
 });
 it('keeps an incomplete invalid-for-publication configuration editable without invoking publish',async()=>{
  const incomplete=config();
  if(!incomplete.pages?.[0])throw new Error('Expected generated home page');
  incomplete.pages[0].sections.push({id:'broken-cta',type:'cta',visible:true,content:{title:'Incomplete draft',buttonText:'Go',buttonHref:'/missing-page'},settings:{}});
  expect(validateSiteConfig(incomplete).valid).toBe(false);
  expect(await provisionTrialWebsite({...params,siteConfig:incomplete})).toMatchObject({ok:true,publicUrl:null});
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({site_config:incomplete,is_published:false}));expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it.each(['error','no-row'])('reports a failed draft receipt without pretending builder readiness (%s)',async failure=>{
  if(failure==='error')mocks.insertError={message:'Database unavailable'};else mocks.insertNoRow=true;
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it('preserves a live published snapshot and private authored content on retry',async()=>{
  mocks.existing={id:'site',organization_id:'organization',user_id:'verified-owner',is_published:true,site_config:{private:'authored'}};
  mocks.snapshot.mockResolvedValue({subdomain:'original-address'});
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:true,publicUrl:expect.stringContaining('original-address')});
  expect(mocks.insert).not.toHaveBeenCalled();expect(mocks.update).not.toHaveBeenCalled();expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it('keeps explicitly unpublished sites private while returning the actual editor',async()=>{
  mocks.existing={id:'site',organization_id:'organization',user_id:'verified-owner',is_published:false,site_config:{private:'authored'}};
  mocks.snapshot.mockResolvedValue({subdomain:'original-address'});
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:true,publicUrl:null,builderUrl:expect.stringContaining('/edit/site')});
  expect(mocks.update).not.toHaveBeenCalled();expect(mocks.rpc).not.toHaveBeenCalled();expect(mocks.snapshot).not.toHaveBeenCalled();
 });
 it('does not invent a live URL from a published flag without a stored snapshot',async()=>{
  mocks.existing={id:'site',organization_id:'organization',user_id:'verified-owner',is_published:true,site_config:{private:'authored'}};
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:true,publicUrl:null});expect(mocks.rpc).not.toHaveBeenCalled();
 });
 it('links only a previously unowned organization draft without rewriting its content or public state',async()=>{
  mocks.existing={id:'site',organization_id:'organization',user_id:null,is_published:false,site_config:{private:'authored'}};
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:true,publicUrl:null});
  expect(mocks.update).toHaveBeenCalledWith({user_id:'verified-owner'});
 });
 it.each(['error','no-row'])('does not claim owner linking succeeded when its receipt fails (%s)',async failure=>{
  mocks.existing={id:'site',organization_id:'organization',user_id:null,is_published:false,site_config:config()};
  if(failure==='error')mocks.linkError={message:'Database unavailable'};else mocks.linkNoRow=true;
  expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});
 });
 it('never reassigns another authenticated owner or another organization',async()=>{
  for(const patch of [{user_id:'other-owner'},{organization_id:'other-organization'}]){
   mocks.existing={id:'site',organization_id:'organization',user_id:'verified-owner',is_published:false,site_config:config(),...patch};
   expect(await provisionTrialWebsite(params)).toMatchObject({ok:false});
  }
  expect(mocks.update).not.toHaveBeenCalled();
 });
});
