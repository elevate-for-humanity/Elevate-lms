// @vitest-environment node
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
const state = vi.hoisted(() => ({
  reservations: [] as any[],
  sites: [] as any[], plan: 'starter', rpc: vi.fn(), generate: vi.fn(), charges: 0,
  duringGeneration: null as null | (() => Promise<void>),
}));
vi.mock('@/lib/apps/website-builder-access', () => ({ getWebsiteBuilderAccess: async () => ({ allowed: true, plan: state.plan, status: 'active', isAdmin: false }) }));
vi.mock('@/lib/apps/sync-subscription', () => ({ syncIndividualAppSubscription: async () => ({ status: 'active' }) }));
vi.mock('@/lib/trial/start-app-trial', () => ({ startAppTrial: vi.fn() }));
vi.mock('@/lib/websites/can-manage-hosted-website', () => ({ canManageHostedWebsite: async () => true }));
vi.mock('@/lib/tenant/website-claims', () => ({ loadVerifiedWebsiteClaims: async () => [] }));
vi.mock('@/lib/tenant/published-website-snapshot', () => ({ loadPublishedWebsiteSnapshot: async () => null }));
vi.mock('@/lib/tenant/site-validation', async original => ({ ...await original<any>(), validateSiteConfig: () => ({ valid: true, errors: [], warnings: [] }) }));
vi.mock('@/lib/ai/orchestrator', () => ({ runAITask: state.generate }));
// Preserve the actual brand, composition, provenance and transaction engine;
// isolate only media provider/storage I/O for the fictional business.
vi.mock('@/lib/website-builder/asset-engine/server', () => ({
  createAssetEngineDeps: async ({ userId, websiteId }: { userId: string; websiteId: string | null }) => ({
    listOwnAssets: async () => [],
    searchLicensed: async () => [],
    storeLicensed: async () => { throw new Error('Unexpected licensed asset'); },
    storeGenerated: async (svg: string, name: string) => {
      expect(svg).toContain('<svg');
      return websiteId ? { url: `https://fixture.supabase.co/storage/v1/object/public/website-assets/${userId}/${websiteId}/${name}.svg` } : null;
    },
    platformLibrary: [],
    maxLicensedResolutions: 0,
  }),
}));

// Generation is chunked now (lib/website-builder/chunked-site-generation):
// the service's turns run through aiChat, one call per chunk, so the
// route's AI seam is aiChat keyed by the chunk correlation id.
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: state.generate }));
vi.mock('@/lib/apps/website-builder-trial', () => ({ consumeWebsiteBuilderCredits: async () => ({ allowed: true, isTrial: true, balance: 1000 }), WEBSITE_BUILDER_TRIAL: { credits: 1000 } }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_path: string, handler: any) => handler }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/apps/marketing/app/apps/website-builder/WebsiteBuilderApp', () => ({ WebsiteBuilderApp: 'website-builder-app' }));
function database() {
  return { auth: { getUser: async () => ({ data: { user: { id: 'owner', email: 'owner@example.com' } } }) }, rpc: state.rpc,
    from(table: string) {
      const filters: Array<(row: any) => boolean> = []; let single = false;
      let insertion: any = null;
      const q: any = { select: () => q, eq: (key: string, value: any) => { filters.push(row => row[key] === value); return q; },
        neq: (key: string, value: any) => { filters.push(row => row[key] !== value); return q; },
        order: () => q, maybeSingle: () => { single = true; return q; },
        insert: (payload: any) => { expect(table).toBe('user_websites'); expect(payload.user_id).toBe('owner'); insertion=structuredClone(payload); return q; },
        single: () => { single = true; return q; },
        then(resolve: any) {
          if(insertion) {
            const reserved = {...insertion,id:'new-website',is_published:false,updated_at:'2026-11-29T12:00:30Z'};
            expect(single).toBe(true);
            state.reservations.push(structuredClone(reserved)); state.sites.push(reserved);
            return Promise.resolve({data:{id:reserved.id,updated_at:reserved.updated_at},error:null}).then(resolve);
          }
          const rows = table === 'user_websites' ? structuredClone(state.sites.filter(row => filters.every(matches => matches(row)))) : [];
          return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve); },
      }; return q;
    },
  };
}
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => database() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => database() }));
import { isUntouchedProvisionedWebsite } from '@/lib/website-builder/draft-authorship';
import { PATCH } from '@/apps/marketing/app/api/apps/website-builder/sites/[websiteId]/route';
import { POST as createSite } from '@/apps/marketing/app/api/apps/website-builder/sites/route';
import { POST as generate } from '@/apps/marketing/app/api/apps/website-builder/ai-generate/route';
import WebsiteBuilderPage from '@/apps/marketing/app/apps/website-builder/page';
const websiteId = '11111111-1111-4111-8111-111111111111';
const request = (body: any, method='PATCH') => new NextRequest('https://www.elevateforhumanity.org/api/apps/website-builder/test', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
function app(node: any): any {
  if (Array.isArray(node)) return node.map(app).find(Boolean);
  if (!React.isValidElement(node)) return null;
  if (node.type === 'website-builder-app') return node;
  return app((node.props as any).children);
}
async function explicitSave() {
  return PATCH(request({ siteConfig: { homepage: { heroTitle: 'Customer-written heading' }, meta: { parisInterviewCompleted: true, customerAuthoredAt: null } } }), { params: Promise.resolve({ websiteId }) });
}
beforeEach(() => {
  vi.clearAllMocks(); state.plan = 'starter'; state.charges = 0; state.reservations = []; state.duringGeneration = null;
  state.sites = [{ id: websiteId, user_id: 'owner', site_name: 'Example Business', organization_id: 'org', subdomain: 'example', site_config: buildDefaultSiteConfig({ organizationName: 'Example Business', contactEmail: 'owner@example.com' }), is_published: false, updated_at: '2026-11-29T12:00:00Z' }];
  state.generate.mockImplementation(async (options: any) => {
    if (state.duringGeneration) await state.duringGeneration();
    const correlationId: string = options?.correlationId ?? '';
    if (correlationId.includes(':chunk:shell')) return { content: JSON.stringify({ branding: { logoText: 'Generated Business', tagline: 'Generated tagline' }, contact: { email: '', phone: '', address: '', hours: [] }, footer: { showLogo: false, layout: 'stacked', socialLinks: [], showContactDetails: false, linkGroups: [] }, seo: { title: 'Generated Business', description: '', keywords: [] }, navigationGroups: [] }), provider: 'elevate' };
    if (correlationId.includes(':chunk:plan-')) return { content: JSON.stringify({ pages: [{ id: 'home', slug: '/', title: 'Home', navLabel: 'Home', showInNavigation: true, seo: { title: 'Home', description: '', keywords: [] }, briefExcerpt: 'A local training business.', sections: [{ type: 'hero', purpose: 'Introduce the business' }] }], morePages: false }), provider: 'elevate' };
    if (correlationId.includes(':chunk:page:')) return { content: JSON.stringify({ sections: [{ type: 'hero', content: { title: 'Generated hero title', text: 'Generated introduction.' }, settings: {} }] }), provider: 'elevate' };
    return { content: '{}', provider: 'elevate' };
  });
  state.rpc.mockImplementation(async (name, args) => {
    const current = state.sites.find(site => site.id === args.p_website_id);
    if (args.p_website_id && (!current || current.updated_at !== args.p_expected_updated_at)) return { data: null, error: { code: 'P0409' } };
    if (name === 'save_website_builder_site') {
      Object.assign(current, { site_name: args.p_site_name, site_config: args.p_site_config, updated_at: '2026-11-29T12:01:00Z' });
      return { data: { website: structuredClone(current), backupRevisionId: 'save-backup' }, error: null };
    }
    if (name === 'commit_website_builder_draft') {
      state.charges += 60;
      const next = { id: args.p_website_id || 'new-website', user_id: 'owner', site_name: args.p_site_name, site_config: args.p_site_config, is_published: false, updated_at: '2026-11-29T12:02:00Z' };
      if (current) Object.assign(current, next); else state.sites.push(next);
      return { data: { website: next, creditsCharged: 60 }, error: null };
    }
    throw new Error('Unexpected RPC');
  });
});
const brief = { businessName: 'Generated Business', brandKit: { primaryColor: '#102b3f', accentColor: '#caa96c', backgroundColor: '#fbf8f1', textColor: '#162c3b', templateId: 'executive' }, brief: 'Create a professional website for a local training business offering practical workforce education and useful contact information.' };
describe('authored trial drafts survive dashboard and generation', () => {
  it('shows a first saved trial draft without falsely completing its interview and never implicitly replaces it', async () => {
    expect(isUntouchedProvisionedWebsite(state.sites[0])).toBe(true);
    expect(app(await WebsiteBuilderPage()).props.websites).toEqual([]);
    expect((await explicitSave()).status).toBe(200);
    expect(state.sites[0].site_config.meta.parisInterviewCompleted).toBe(false);
    expect(state.sites[0].site_config.meta.customerAuthoredAt).toEqual(expect.any(String));
    expect(app(await WebsiteBuilderPage()).props.websites).toContainEqual(expect.objectContaining({ id: websiteId }));
    expect((await generate(request(brief, 'POST'))).status).toBe(409);
    expect(state.generate).not.toHaveBeenCalled(); expect(state.charges).toBe(0);
    expect(state.sites[0].site_config.homepage.heroTitle).toBe('Customer-written heading');
  });
  it('marks an explicit blank creation as authored without manufacturing interview completion', async () => {
    const response = await createSite(request({ siteName: 'My saved draft' }, 'POST'));
    expect(response.status).toBe(200);
    expect(state.rpc).toHaveBeenLastCalledWith('commit_website_builder_draft', expect.objectContaining({ p_operation: 'import', p_site_config: expect.objectContaining({ meta: expect.objectContaining({ parisInterviewCompleted: false, customerAuthoredAt: expect.any(String) }) }) }));
    expect(isUntouchedProvisionedWebsite(state.sites[0])).toBe(false);
    expect(app(await WebsiteBuilderPage()).props.websites).toContainEqual(expect.objectContaining({ id: websiteId }));
  });
  it('never reuses a published or renamed legacy default', () => {
    expect(isUntouchedProvisionedWebsite({ ...state.sites[0], is_published: true })).toBe(false);
    expect(isUntouchedProvisionedWebsite({ ...state.sites[0], site_name: 'Customer rename' })).toBe(false);
  });
  it('keeps legacy edited drafts visible and occupied even without a new authorship marker', async () => {
    state.sites[0].site_config.pages[0].sections[0].content.title = 'An existing customer edit';
    expect(isUntouchedProvisionedWebsite(state.sites[0])).toBe(false);
    expect(app(await WebsiteBuilderPage()).props.websites).toContainEqual(expect.objectContaining({ id: websiteId }));
    expect((await generate(request(brief, 'POST'))).status).toBe(409); expect(state.generate).not.toHaveBeenCalled();
  });
  it('asks for a real brand without invoking inference, committing or charging a new site', async () => {
    await explicitSave(); state.plan = 'professional'; state.rpc.mockClear();
    const response = await generate(request({...brief,brandKit:null}, 'POST'));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({error:'BRAND_KIT_REQUIRED'});
    expect(state.generate).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.charges).toBe(0);
    expect(state.reservations).toHaveLength(0);
  });
  it('creates an allowed second website instead of silently reusing an authored draft', async () => {
    await explicitSave(); state.plan = 'professional';
    expect((await generate(request(brief, 'POST'))).status).toBe(201);
    expect(state.rpc).toHaveBeenLastCalledWith('commit_website_builder_draft', expect.objectContaining({ p_website_id: 'new-website', p_expected_updated_at: '2026-11-29T12:00:30Z' }));
    expect(state.reservations).toHaveLength(1);
    expect(isUntouchedProvisionedWebsite(state.reservations[0])).toBe(true);
    expect(state.sites[0].site_config.homepage.heroTitle).toBe('Customer-written heading'); expect(state.sites).toHaveLength(2);
    expect(state.sites[1].site_config.meta.assetEngine.brandKit.source).toBe('owner-supplied');
    expect(state.sites[1].site_config.branding.primaryColor.toLowerCase()).toBe('#102b3f');
  });
  it('retains compare-and-swap when a customer saves an untouched placeholder during AI generation', async () => {
    state.duringGeneration = async () => { state.duringGeneration = null; expect((await explicitSave()).status).toBe(200); };
    expect((await generate(request(brief, 'POST'))).status).toBe(409);
    expect(state.rpc).toHaveBeenLastCalledWith('commit_website_builder_draft', expect.objectContaining({ p_website_id: websiteId, p_expected_updated_at: '2026-11-29T12:00:00Z' }));
    expect(state.charges).toBe(0); expect(state.sites[0].site_config.homepage.heroTitle).toBe('Customer-written heading');
  });
});


it('does not commit or charge after inference returns for a cancelled request', async () => {
  const controller = new AbortController();
  state.duringGeneration = async () => { controller.abort(); };
  const req = new NextRequest('https://example.com/api/apps/website-builder/ai-generate', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(brief), signal: controller.signal,
  });
  await expect(generate(req)).rejects.toThrow();
  expect(state.rpc).not.toHaveBeenCalled();
  expect(state.charges).toBe(0);
});

it('does not create a second placeholder or charge when a new generation is cancelled', async () => {
  state.plan = 'professional';
  await explicitSave();
  state.rpc.mockClear();
  const controller = new AbortController();
  state.duringGeneration = async () => { controller.abort(); };
  const req = new NextRequest('https://example.com/api/apps/website-builder/ai-generate', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(brief), signal: controller.signal,
  });
  await expect(generate(req)).rejects.toThrow();
  expect(state.reservations).toHaveLength(0);
  expect(state.rpc).not.toHaveBeenCalled();
  expect(state.sites).toHaveLength(1);
  expect(state.sites[0].site_config.homepage.heroTitle).toBe('Customer-written heading');
  expect(state.charges).toBe(0);
});

it('streams the real committed result while retaining the authored draft', async () => {
  state.plan = 'professional';
  await explicitSave();
  const req = new NextRequest('https://example.com/api/apps/website-builder/ai-generate', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
    body: JSON.stringify(brief),
  });
  const response = await generate(req);
  const frames = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  expect(frames[0]).toEqual({ type: 'progress' });
  expect(frames.at(-1)).toMatchObject({ type: 'result', status: 201, body: { generated: true, website: { id: 'new-website' } } });
  expect(state.charges).toBe(60);
  expect(state.sites[0].site_config.homepage.heroTitle).toBe('Customer-written heading');
});
