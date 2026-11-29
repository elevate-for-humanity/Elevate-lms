import type { SupabaseClient } from '@/lib/supabase';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

export type PublishedWebsiteSnapshot = {
  website_id: string;
  subdomain: string;
  site_name: string;
  site_config: TenantSiteConfig;
};

/** No fallback to site_config: that field is an editable private draft. */
export async function loadPublishedWebsiteSnapshot(
  db: SupabaseClient,
  key: { websiteId: string } | { subdomain: string },
): Promise<PublishedWebsiteSnapshot | null> {
  let query = db.from('website_publications').select('website_id,subdomain,site_name,site_config');
  query = 'websiteId' in key ? query.eq('website_id', key.websiteId) : query.eq('subdomain', key.subdomain);
  const { data, error } = await query.maybeSingle();
  if (error || !data || !data.site_config || typeof data.site_config !== 'object' || Array.isArray(data.site_config)) return null;
  return data as PublishedWebsiteSnapshot;
}
