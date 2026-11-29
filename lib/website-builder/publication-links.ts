import type { SupabaseClient } from '@/lib/supabase';

type WebsiteIdentity = { id: string; is_published?: boolean | null };

export type WebsitePublicationLinks = {
  publicUrl: string | null;
  publishedSubdomain: string | null;
};

/** Call only with websites already authorized for the current account. */
export async function withWebsitePublicationLinks<T extends WebsiteIdentity>(
  db: SupabaseClient,
  websites: T[],
): Promise<Array<T & WebsitePublicationLinks>> {
  const ids = websites.filter((site) => site.is_published === true).map((site) => site.id);
  const publications = new Map<string, string>();
  if (ids.length) {
    const { data, error } = await db.from('website_publications')
      .select('website_id,subdomain').in('website_id', ids);
    if (error) throw new Error('Published website addresses could not be loaded.');
    for (const row of data || []) {
      if (typeof row.subdomain === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(row.subdomain)) {
        publications.set(row.website_id, row.subdomain);
      }
    }
  }
  return websites.map((site) => {
    const publishedSubdomain = site.is_published === true ? publications.get(site.id) || null : null;
    return {
      ...site,
      publishedSubdomain,
      publicUrl: publishedSubdomain ? `/sites/${publishedSubdomain}` : null,
    };
  });
}
