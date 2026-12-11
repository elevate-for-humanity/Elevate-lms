import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import type { NextRequest } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { tenantSlugFromAppHost } from '@/lib/tenant/middleware-tenant-routing';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';
import { loadPublishedOfferings } from '@/lib/tenant/published-offerings';
import type { PublishedTenantSite, TenantSiteConfig } from '@/lib/tenant/site-types';

const RESERVED_ELEVATE_HOSTS = new Set([
  'elevateforhumanity.org',
  'www.elevateforhumanity.org',
  'app.elevateforhumanity.org',
  'admin.elevateforhumanity.org',
  'portal.elevateforhumanity.org',
  'store.elevateforhumanity.org',
  'testing.elevateforhumanity.org',
]);

/** Public path previews must resolve to the same published site as its custom host. */
export function tenantSlugFromSiteReferrer(host: string, referrer: string | null): string | null {
  if (!RESERVED_ELEVATE_HOSTS.has(host) || !referrer) return null;
  try {
    const url = new URL(referrer);
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== host) return null;
    const match = url.pathname.match(/^\/sites\/([a-z0-9][a-z0-9-]{0,62})(?:\/|$)/i);
    return match ? match[1].toLowerCase() : null;
  } catch { return null; }
}

function requestHost(request: NextRequest) {
  const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  return (forwarded || request.headers.get('host') || '').split(':')[0].toLowerCase();
}

export type ResolvedPublicTenant = {
  websiteId: string;
  ownerUserId: string | null;
  subdomain: string | null;
  host: string;
  externalBackend: { url: string; publishableKey: string } | null;
  previewSite?: PublishedTenantSite;
};

function externalBackendFromConfig(config: unknown): ResolvedPublicTenant['externalBackend'] {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const meta = (config as Record<string, unknown>).meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const backend = (meta as Record<string, unknown>).externalBackend;
  if (!backend || typeof backend !== 'object' || Array.isArray(backend)) return null;
  const url = typeof (backend as any).url === 'string' ? (backend as any).url.trim() : '';
  const publishableKey = typeof (backend as any).publishableKey === 'string' ? (backend as any).publishableKey.trim() : '';
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !publishableKey) return null;
  return { url, publishableKey };
}

async function ownerCanServeWebsite(db: Awaited<ReturnType<typeof requireAdminClient>>, ownerUserId: string | null) {
  // Legacy organization-owned sites without a user owner continue through the
  // organization path. User-owned Website Builder sites require a current paid
  // subscription or unexpired trial every time the public host is resolved.
  if (!ownerUserId) return true;
  const access = await getWebsiteBuilderAccess(ownerUserId, db);
  return access.allowed;
}

/** Resolve only a currently published Website Builder tenant with active access. */
export async function resolvePublishedTenantFromRequest(
  request: NextRequest,
): Promise<ResolvedPublicTenant | null> {
  const host = requestHost(request);
  if (!host) return null;
  const db = await requireAdminClient();

  const previewId = request.headers.get('x-website-preview-id');
  if (previewId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(previewId)) return null;
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return null;
    const session = await createClient();
    const verified = await getVerifiedUser(session);
    const user = verified.user;
    const authError = verified.error;
    if (authError || !user) return null;
    if (!(await canManageHostedWebsite(db, previewId, user.id))) return null;
    if (!(await getWebsiteBuilderAccess(user.id, session)).allowed) return null;
    const { data: row, error } = await db.from('user_websites')
      .select('id,user_id,subdomain,site_name,organization_id,site_config').eq('id', previewId).maybeSingle();
    if (error || !row) return null;
    const config = row.site_config as TenantSiteConfig | null;
    if (!config?.homepage?.heroTitle || !config.branding?.primaryColor) return null;
    return {
      websiteId: row.id, ownerUserId: row.user_id, subdomain: row.subdomain, host,
      externalBackend: externalBackendFromConfig(config),
      previewSite: { id: row.id, subdomain: row.subdomain || '', siteName: row.site_name || '', organizationId: row.organization_id, config: await loadPublishedOfferings(ensureComposableSiteConfig(config)) },
    };
  }

  const slug = tenantSlugFromAppHost(host) || tenantSlugFromSiteReferrer(host, request.headers.get('referer'));
  if (slug) {
    const snapshot = await loadPublishedWebsiteSnapshot(db, { subdomain: slug });
    if (!snapshot) return null;
    const { data } = await db
      .from('user_websites')
      .select('id, user_id')
      .eq('id', snapshot.website_id)
      .eq('is_published', true)
      .maybeSingle();
    if (!data) return null;
    if (!(await ownerCanServeWebsite(db, data.user_id ?? null))) return null;
    return { websiteId: data.id, ownerUserId: data.user_id ?? null, subdomain: snapshot.subdomain, host, externalBackend: externalBackendFromConfig(snapshot.site_config) };
  }

  if (RESERVED_ELEVATE_HOSTS.has(host) || host.endsWith('.elevateforhumanity.org')) {
    return null;
  }

  const { data: domain } = await db
    .from('website_domains')
    .select('website_id')
    .ilike('hostname', host)
    .eq('status', 'active')
    .maybeSingle();
  if (!domain?.website_id) return null;

  const { data: website } = await db
    .from('user_websites')
    .select('id, user_id')
    .eq('id', domain.website_id)
    .eq('is_published', true)
    .maybeSingle();
  if (!website) return null;
  const snapshot = await loadPublishedWebsiteSnapshot(db, { websiteId: website.id });
  if (!snapshot) return null;
  if (!(await ownerCanServeWebsite(db, website.user_id ?? null))) return null;
  return { websiteId: website.id, ownerUserId: website.user_id ?? null, subdomain: snapshot.subdomain, host, externalBackend: externalBackendFromConfig(snapshot.site_config) };
}
