import { validateSiteConfig } from '@/lib/tenant/site-validation';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import 'server-only';

import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { tenantPublicSiteUrl } from '@/lib/tenant/public-site-url';

export type ProvisionTrialWebsiteParams = {
  organizationId: string;
  organizationName: string;
  subdomain: string;
  trialEndsAt?: string | null;
  contactEmail?: string;
  industry?: string;
  websiteMode?: 'new_site' | 'existing_site' | 'api_embed';
  siteConfig?: TenantSiteConfig;
};

export type ProvisionTrialWebsiteResult =
  | { ok: true; websiteId: string; publicUrl: string }
  | { ok: false; error: string };

export async function provisionTrialWebsite(
  params: ProvisionTrialWebsiteParams,
): Promise<ProvisionTrialWebsiteResult> {
  const {
    organizationId,
    organizationName,
    subdomain,
    trialEndsAt = null,
    contactEmail,
    industry,
    websiteMode = 'new_site',
    siteConfig: overrideConfig,
  } = params;

  const db = await requireAdminClient();
  const slug = subdomain.trim().toLowerCase();
  const config =
    overrideConfig ??
    buildDefaultSiteConfig({
      organizationName,
      industry: industry ?? 'General',
      contactEmail,
    });

  if (websiteMode === 'existing_site') {
    config.homepage.heroCtaText = 'Enroll Now';
    config.homepage.heroSubtitle =
      'Connect your existing website to Elevate enrollment and learner management.';
  }

  const payload: Record<string, unknown> = {
    organization_id: organizationId,
    subdomain: slug,
    site_name: organizationName,
    template_id: config.template.id,
    is_published: false,
    site_config: config,
    trial_ends_at: trialEndsAt,
    updated_at: new Date().toISOString(),
  };

  const { data: existing, error: existingError } = await db
    .from('user_websites')
    .select('id,user_id,is_published,updated_at')
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (existingError) {
    logger.error('[provisionTrialWebsite] existing website lookup failed', existingError, {
      organizationId,
    });
    return { ok: false, error: 'Failed to inspect existing trial website' };
  }

  try {
    if (existing?.id) {
      const published = await loadPublishedWebsiteSnapshot(db, { websiteId: existing.id });
      if (published && existing.is_published === true) {
        return { ok: true, websiteId: existing.id, publicUrl: tenantPublicSiteUrl(published.subdomain) };
      }
      // A later workspace retry is not an explicit request to revive an
      // unpublished website or overwrite an owner's current private draft.
      if (published || existing.user_id) {
        return { ok: false, error: 'Website publication requires review in Website Builder.' };
      }
    }
    const validation = validateSiteConfig(config);
    if (!validation.valid) return { ok: false, error: 'Trial website requires content review before publication.' };

    let target = existing;
    if (!target) {
      const { data, error } = await db.from('user_websites')
        .insert({ ...payload, created_at: new Date().toISOString() })
        .select('id,user_id,is_published,updated_at').maybeSingle();
      if (error || !data?.id) return { ok: false, error: 'Could not prepare trial website draft.' };
      target = data;
    }
    const { data: saved, error } = await db.rpc('save_website_builder_site', {
      p_website_id: target.id,
      p_actor_id: target.user_id || null,
      p_expected_updated_at: target.updated_at,
      p_site_name: organizationName,
      p_subdomain: slug,
      p_site_config: config,
      p_publish: true,
      p_reason: 'provision',
    });
    if (error || saved?.website?.is_published !== true) {
      return { ok: false, error: 'Trial website publication did not complete. The draft remains available for retry.' };
    }
    return { ok: true, websiteId: target.id, publicUrl: tenantPublicSiteUrl(slug) };

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('[provisionTrialWebsite] failed', err instanceof Error ? err : undefined, {
      organizationId,
    });
    return { ok: false, error: msg };
  }
}
