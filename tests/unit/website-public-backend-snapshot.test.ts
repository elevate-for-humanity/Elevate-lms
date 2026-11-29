import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks=vi.hoisted(()=>({admin:vi.fn(),access:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({requireAdminClient:mocks.admin}));
vi.mock('@/lib/apps/website-builder-access',()=>({getWebsiteBuilderAccess:mocks.access}));
import { resolvePublishedTenantFromRequest } from '@/lib/tenant/resolve-public-tenant';
const liveBackend={url:'https://live-project.supabase.co',publishableKey:'live-public-key'};
function setup(published=true,snapshot=true){
 const from=vi.fn((table:string)=>{
  const q={select:()=>q,eq:()=>q,ilike:()=>q,maybeSingle:async()=>({data:table==='website_domains'?{website_id:'site'}:table==='website_publications'?(snapshot?{website_id:'site',subdomain:'live-site',site_name:'Live',site_config:{meta:{externalBackend:liveBackend}}}:null):published?{id:'site',user_id:'owner',subdomain:'draft-site',site_config:{meta:{externalBackend:{url:'https://draft-project.supabase.co',publishableKey:'draft-key'}}}}:null})};return q;
 });mocks.admin.mockResolvedValue({from});return from;
}
beforeEach(()=>{vi.clearAllMocks();mocks.access.mockResolvedValue({allowed:true});});
describe('public tenant backend snapshot isolation',()=>{
 it('uses the published backend for the published app subdomain',async()=>{
  setup();const result=await resolvePublishedTenantFromRequest(new NextRequest('https://live-site.app.elevateforhumanity.org/api/tenant-sites/contact',{headers:{host:'live-site.app.elevateforhumanity.org'}}));
  expect(result?.externalBackend).toEqual(liveBackend);expect(result?.subdomain).toBe('live-site');
 });
 it('uses the published backend for a verified custom hostname',async()=>{
  setup();const result=await resolvePublishedTenantFromRequest(new NextRequest('https://business.example/api/tenant-sites/contact',{headers:{host:'business.example'}}));
  expect(result?.externalBackend).toEqual(liveBackend);
 });
 it('never falls back to draft backend settings when the publication is missing',async()=>{
  setup(true,false);expect(await resolvePublishedTenantFromRequest(new NextRequest('https://business.example/api/tenant-sites/contact',{headers:{host:'business.example'}}))).toBeNull();
 });
 it('keeps the public API offline after explicit unpublish',async()=>{
  setup(false);expect(await resolvePublishedTenantFromRequest(new NextRequest('https://business.example/api/tenant-sites/contact',{headers:{host:'business.example'}}))).toBeNull();
 });
});
