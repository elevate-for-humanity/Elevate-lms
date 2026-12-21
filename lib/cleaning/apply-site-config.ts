import 'server-only';
import { prepareCleaningSiteConfig } from './site-config';
import { CLEANING_SITE } from './server';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

export const CLEANING_SUBDOMAIN = '2exclusive-platinum-cleaning';

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Guarded, idempotent apply of the cleaning commerce configuration.
 *
 * The published snapshot is the public authority (cleaningContext reads it),
 * so this prepares THAT config with enableCommerce=true and republishes it
 * through the existing save_website_builder_site RPC (revision backup +
 * optimistic updated_at check included). Guards, all fail-closed with no
 * write: exact cleaning site + subdomain, site published, publication row
 * present, and the editable draft must not diverge from the published
 * snapshot (a divergent draft is owner work that must never be clobbered;
 * it needs manual reconciliation). When the prepared config already equals
 * the published config this is a no-op, so the cron sweeper can call it on
 * every run safely.
 */
export async function applyCleaningCommerceConfig(db: any): Promise<{
  applied: boolean;
  alreadyApplied: boolean;
  reason?: string;
}> {
  const siteResult = await db
    .from('user_websites')
    .select('id,user_id,site_name,subdomain,site_config,is_published,updated_at')
    .eq('id', CLEANING_SITE)
    .maybeSingle();
  if (siteResult.error) throw new Error('Cleaning website could not be loaded for config apply.');
  const site = siteResult.data;
  if (!site) return { applied: false, alreadyApplied: false, reason: 'cleaning_site_not_found' };
  if (site.subdomain !== CLEANING_SUBDOMAIN)
    return { applied: false, alreadyApplied: false, reason: 'cleaning_subdomain_mismatch' };
  if (site.is_published !== true)
    return { applied: false, alreadyApplied: false, reason: 'cleaning_site_not_published' };
  if (!site.user_id) return { applied: false, alreadyApplied: false, reason: 'cleaning_site_owner_missing' };

  const publicationResult = await db
    .from('website_publications')
    .select('website_id,subdomain,site_name,site_config')
    .eq('website_id', CLEANING_SITE)
    .maybeSingle();
  if (publicationResult.error) throw new Error('Cleaning publication could not be loaded for config apply.');
  const publication = publicationResult.data;
  if (!publication?.site_config)
    return { applied: false, alreadyApplied: false, reason: 'cleaning_publication_missing' };
  if (publication.subdomain !== CLEANING_SUBDOMAIN)
    return { applied: false, alreadyApplied: false, reason: 'cleaning_publication_subdomain_mismatch' };

  // Never overwrite a divergent editable draft with the published snapshot.
  if (stable(site.site_config) !== stable(publication.site_config))
    return { applied: false, alreadyApplied: false, reason: 'cleaning_draft_diverges_from_published' };

  const prepared = prepareCleaningSiteConfig(publication.site_config as TenantSiteConfig, true);
  if (stable(prepared) === stable(publication.site_config))
    return { applied: false, alreadyApplied: true };

  const saved = await db.rpc('save_website_builder_site', {
    p_website_id: CLEANING_SITE,
    p_actor_id: site.user_id,
    p_expected_updated_at: site.updated_at,
    p_site_name: publication.site_name || site.site_name,
    p_subdomain: CLEANING_SUBDOMAIN,
    p_site_config: prepared,
    p_publish: true,
    p_reason: 'publish',
  });
  if (saved.error || !saved.data?.website)
    throw new Error('Cleaning commerce config could not be published. No partial apply was recorded.');
  return { applied: true, alreadyApplied: false };
}
