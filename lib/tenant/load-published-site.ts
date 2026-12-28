import { requireAdminClient } from '@/lib/supabase/admin';
import type { PublishedTenantSite } from '@/lib/tenant/site-types';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { loadPublishedOfferings } from '@/lib/tenant/published-offerings';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { applyLegacy83SandboxParity } from '@/lib/tenant/legacy83-sandbox-parity';

async function publicParisEnabled(db: Awaited<ReturnType<typeof requireAdminClient>>, websiteId: string) {
  const { data, error } = await db.from('website_paris_workspaces').select('enabled').eq('website_id', websiteId).maybeSingle();
  return !error && data?.enabled === true;
}

export async function loadPublishedSiteBySubdomain(subdomain: string): Promise<PublishedTenantSite | null> {
  const db = await requireAdminClient();
  const slug = subdomain.trim().toLowerCase();
  if (!slug) return null;
  // The live address is part of the published snapshot. Editing a draft's
  // subdomain, title or configuration cannot move or rewrite the live site.
  let snapshot = await loadPublishedWebsiteSnapshot(db, { subdomain: slug });
  let site;
  if (snapshot) {
    const { data, error } = await db.from('user_websites')
      .select('id,user_id,organization_id,is_published').eq('id', snapshot.website_id).maybeSingle();
    if (error) return null;
    site = data;
  } else {
    // A known draft/unpublished address must not fall through to an alias.
    const { data: direct, error } = await db.from('user_websites').select('id').eq('subdomain', slug).maybeSingle();
    if (error || direct) return null;
    const { data: org, error: orgError } = await db.from('organizations')
      .select('id,status').eq('slug', slug).maybeSingle();
    if (orgError || !org || ['trial_expired', 'archived'].includes(org.status)) return null;
    const { data, error: siteError } = await db.from('user_websites')
      .select('id,user_id,organization_id,is_published').eq('organization_id', org.id)
      .order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (siteError || !data || data.is_published !== true) return null;
    site = data;
    snapshot = await loadPublishedWebsiteSnapshot(db, { websiteId: site.id });
  }
  if (!site || site.is_published !== true || !snapshot) return null;
  if (site.user_id && !(await getWebsiteBuilderAccess(site.user_id, db)).allowed) return null;
  return {
    id: site.id,
    subdomain: snapshot.subdomain,
    siteName: snapshot.site_name,
    organizationId: site.organization_id,
    config: await loadPublishedOfferings(applyLegacy83SandboxParity(site.id, snapshot.subdomain, ensureComposableSiteConfig(snapshot.site_config))),
    parisEnabled: await publicParisEnabled(db, site.id),
  };
}
