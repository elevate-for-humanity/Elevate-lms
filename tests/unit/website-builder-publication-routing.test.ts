import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { loadPublishedSiteBySubdomain } from '@/lib/tenant/load-published-site';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), access: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
vi.mock('@/lib/apps/website-builder-access', () => ({ getWebsiteBuilderAccess: mocks.access }));
vi.mock('@/lib/tenant/published-offerings', () => ({ loadPublishedOfferings: async (config: unknown) => config }));
const live = buildDefaultSiteConfig({ organizationName: 'Live business' });
function database(results: Array<{ data: unknown; error?: unknown }>) {
  const tables: string[] = [];
  const from = vi.fn((table: string) => {
    tables.push(table);
    const query = { select: vi.fn(() => query), eq: vi.fn(() => query), order: vi.fn(() => query), limit: vi.fn(() => query), maybeSingle: vi.fn(async () => results.shift() || { data: null }) };
    return query;
  });
  mocks.admin.mockResolvedValue({ from });
  return tables;
}
const published = { website_id:'site', subdomain:'business',site_name:'Live business',site_config:live };
beforeEach(() => { vi.clearAllMocks(); mocks.access.mockResolvedValue({ allowed: true }); });
describe('public website publication boundaries', () => {
  it('keeps an explicitly unpublished address offline without organization fallback', async () => {
    const tables=database([{ data:published },{ data:{id:'site',is_published:false} }]);
    expect(await loadPublishedSiteBySubdomain('business')).toBeNull();
    expect(tables).toEqual(['website_publications','user_websites']);
  });
  it('does not generate a public website for an organization with no published site', async () => {
    database([{data:null},{data:null},{data:{id:'org',status:'active'}},{data:null}]);
    expect(await loadPublishedSiteBySubdomain('business')).toBeNull();
  });
  it('does not serve an unpublished site through its organization alias', async () => {
    database([{data:null},{data:null},{data:{id:'org',status:'active'}},{data:{id:'site',is_published:false}}]);
    expect(await loadPublishedSiteBySubdomain('business')).toBeNull();
  });
  it('serves the durable snapshot despite draft edits, rename and embedded fake publication metadata', async () => {
    database([{data:published},{data:{id:'site',user_id:'owner',is_published:true,site_name:'Draft rename',subdomain:'draft-address',site_config:{homepage:{heroTitle:'Private draft'},meta:{publishedSnapshot:'forged'}}}},{data:{enabled:false}}]);
    const site=await loadPublishedSiteBySubdomain('business');
    expect(site?.id).toBe('site');expect(site?.siteName).toBe('Live business');
    expect(site?.subdomain).toBe('business');expect(site?.config.homepage.heroTitle).toBe(live.homepage.heroTitle);
    expect(mocks.access).toHaveBeenCalled();
  });
  it('never renders a draft when its published snapshot is missing or invalid', async () => {
    database([{data:null},{data:{id:'draft',is_published:true,site_config:live}}]);
    expect(await loadPublishedSiteBySubdomain('business')).toBeNull();
  });
  it('fails closed when current publication state cannot be read', async () => {
    database([{data:published},{data:null,error:{message:'read unavailable'}}]);
    expect(await loadPublishedSiteBySubdomain('business')).toBeNull();
  });
});
