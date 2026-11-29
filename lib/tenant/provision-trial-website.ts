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
  /** Internal callers derive this from Auth, never from a request actor field. */
  ownerUserId?: string;
};
export type ProvisionTrialWebsiteResult =
  | { ok: true; websiteId: string; builderUrl: string; publicUrl: string | null }
  | { ok: false; error: string };
const editableConfig = (value: unknown) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const builderUrl = (id: string) => `https://www.elevateforhumanity.org/apps/website-builder/edit/${id}`;

/** Provision private editor resources. Public publication is a separate explicit
 * validated PATCH; incomplete new templates must remain editable and offline. */
export async function provisionTrialWebsite(params: ProvisionTrialWebsiteParams): Promise<ProvisionTrialWebsiteResult> {
  const db = await requireAdminClient();
  const { organizationId,organizationName,subdomain,trialEndsAt=null,contactEmail,industry,websiteMode='new_site',ownerUserId } = params;
  try {
    const { data: existing,error: lookupError } = await db.from('user_websites')
      .select('id,user_id,organization_id,is_published,site_config').eq('organization_id',organizationId).maybeSingle();
    if (lookupError) return {ok:false,error:'Failed to inspect existing trial website'};
    let target = existing;
    if (target) {
      if (target.organization_id !== organizationId || !editableConfig(target.site_config)) return {ok:false,error:'The existing website draft could not be verified.'};
      if (ownerUserId && target.user_id && target.user_id !== ownerUserId) return {ok:false,error:'This website is already linked to another owner.'};
      if (ownerUserId && !target.user_id) {
        // Claim only an unowned draft in this exact verified organization. Never
        // overwrite its configuration, public state, or a concurrently set owner.
        const {data:linked,error:linkError} = await db.from('user_websites').update({user_id:ownerUserId})
          .eq('id',target.id).eq('organization_id',organizationId).is('user_id',null)
          .select('id,user_id,organization_id,is_published,site_config').maybeSingle();
        if (linkError || !linked || linked.user_id !== ownerUserId || linked.organization_id !== organizationId || !editableConfig(linked.site_config)) {
          return {ok:false,error:'Website owner linking could not be confirmed. Retry to reconcile.'};
        }
        target = linked;
      }
    } else {
      const config = params.siteConfig ?? buildDefaultSiteConfig({organizationName,industry:industry ?? 'General',contactEmail});
      if (websiteMode === 'existing_site') {
        config.homepage.heroCtaText='Enroll Now';
        config.homepage.heroSubtitle='Connect your existing website to Elevate enrollment and learner management.';
      }
      const {data:inserted,error:insertError} = await db.from('user_websites').insert({
        organization_id:organizationId,user_id:ownerUserId || null,subdomain:subdomain.trim().toLowerCase(),
        site_name:organizationName,template_id:config.template.id,is_published:false,status:'draft',site_config:config,
        trial_ends_at:trialEndsAt,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),
      }).select('id,user_id,organization_id,is_published,site_config').maybeSingle();
      if (insertError || !inserted?.id || inserted.organization_id !== organizationId || inserted.is_published !== false ||
        !editableConfig(inserted.site_config) || (ownerUserId && inserted.user_id !== ownerUserId)) {
        return {ok:false,error:'Could not confirm the private trial website draft.'};
      }
      target=inserted;
    }
    const published = target.is_published === true ? await loadPublishedWebsiteSnapshot(db,{websiteId:target.id}) : null;
    return {ok:true,websiteId:target.id,builderUrl:builderUrl(target.id),
      publicUrl:published ? tenantPublicSiteUrl(published.subdomain) : null};
  } catch(error) {
    logger.error('[provisionTrialWebsite] private draft setup failed',error instanceof Error?error:undefined,{organizationId});
    return {ok:false,error:'Private trial website setup could not complete.'};
  }
}
