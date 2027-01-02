import 'server-only';

import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { commitWebsiteDraft } from '@/lib/apps/website-builder-draft-commit';
import { markWebsiteDraftAuthored } from '@/lib/website-builder/draft-authorship';
import { classifyImageSource } from '@/lib/website-builder/publish-qa';
import { assertSafePublicImportUrl } from '@/lib/websites/import-site-service';
import { importSitePages, type ImportFetch, type SiteImportResult } from './site-import';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

/**
 * Persistence half of the site import engine: turns importSitePages'
 * TenantSiteConfig into a real builder draft through the builder's own
 * lifecycle — commit_website_builder_draft with operation 'import'
 * (the same RPC the sites route uses), which writes user_websites and,
 * on the follow-up commit, the before_import website_revisions snapshot.
 *
 * Imported images go through the builder's asset handling: any image
 * hosted outside the platform is downloaded (through the import SSRF
 * guard) and re-uploaded to the website-assets bucket under
 * {userId}/{websiteId}/imported/…, so the asset belongs to the importing
 * site's owner exactly as publish-qa's ownership contract requires
 * (website-assets/{userId}/{websiteId}/ paths). Platform and relative
 * images already classify as platform/relative and are kept as-is. An
 * image that cannot be fetched is left pointing at its source and named
 * in the result — content is never silently dropped over a picture.
 */

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};
const MAX_IMAGE_BYTES = 8_000_000;

export type SiteImportDraftResult = SiteImportResult & {
  website: { id: string; site_name: string | null; subdomain: string | null; is_published: boolean | null; updated_at: string | null };
  rehostedImages: Array<{ from: string; to: string }>;
  skippedImages: Array<{ url: string; reason: string }>;
};

function collectImageUrls(config: TenantSiteConfig): string[] {
  const urls = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value) && /\.(?:jpe?g|png|webp|gif|svg|avif)(?:[?#]|$)/i.test(value)) urls.add(value);
      return;
    }
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach(walk);
  };
  walk(config.pages || []);
  if (config.homepage?.heroImage) urls.add(config.homepage.heroImage);
  if (config.branding?.logoImage) urls.add(config.branding.logoImage);
  return [...urls];
}

function replaceImageUrl(config: TenantSiteConfig, from: string, to: string): void {
  const walk = (value: unknown): unknown => {
    if (value === from) return to;
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        (value as Record<string, unknown>)[key] = walk(entry);
      }
    }
    return value;
  };
  walk(config);
}

async function rehostExternalImages(
  admin: SupabaseClient<any>,
  args: { userId: string; websiteId: string; config: TenantSiteConfig; fetchImpl?: ImportFetch },
): Promise<{ rehosted: SiteImportDraftResult['rehostedImages']; skipped: SiteImportDraftResult['skippedImages'] }> {
  const rehosted: SiteImportDraftResult['rehostedImages'] = [];
  const skipped: SiteImportDraftResult['skippedImages'] = [];
  const bucket = admin.storage.from('website-assets');

  for (const url of collectImageUrls(args.config)) {
    if (classifyImageSource(url).kind !== 'external') continue;
    try {
      const parsed = new URL(url);
      assertSafePublicImportUrl(parsed);
      const response = await fetch(parsed.href, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ElevateWebsiteImporter/1.0)' },
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`source image returned ${response.status}`);
      const contentType = (response.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || '';
      const extension = IMAGE_EXTENSIONS[contentType];
      if (!extension) throw new Error(`source image is not a supported image type (${contentType || 'unknown'})`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('source image is empty or larger than 8 MB');
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
      const path = `${args.userId}/${args.websiteId}/imported/${hash}.${extension}`;
      const { error } = await bucket.upload(path, bytes, { contentType, cacheControl: '31536000', upsert: true });
      if (error) throw new Error(`asset store failed: ${error.message}`);
      const publicUrl = bucket.getPublicUrl(path).data.publicUrl;
      replaceImageUrl(args.config, url, publicUrl);
      rehosted.push({ from: url, to: publicUrl });
    } catch (error) {
      skipped.push({ url, reason: error instanceof Error ? error.message : 'image re-host failed' });
    }
  }
  return { rehosted, skipped };
}

export async function importSiteToDraft(
  admin: SupabaseClient<any>,
  args: {
    userId: string;
    startUrl: string;
    plan: string;
    fetchImpl?: ImportFetch;
    maxPages?: number;
  },
): Promise<SiteImportDraftResult> {
  const imported = await importSitePages(args.startUrl, { fetchImpl: args.fetchImpl, maxPages: args.maxPages });
  const plan = ['starter', 'professional', 'enterprise'].includes(args.plan) ? args.plan : 'starter';

  const first = await commitWebsiteDraft(admin, {
    p_actor_id: args.userId,
    p_website_id: null,
    p_expected_updated_at: null,
    p_site_name: imported.siteName.slice(0, 120),
    p_template_id: imported.config.template.id,
    p_site_config: markWebsiteDraftAuthored(imported.config),
    p_plan: plan,
    p_operation: 'import',
    p_charge_trial: false,
  });
  if (first.error || !first.data?.website) {
    throw new Error(`Could not commit imported website draft (${first.error?.code || 'no website returned'})`);
  }
  const website = first.data.website as SiteImportDraftResult['website'];

  const { rehosted, skipped } = await rehostExternalImages(admin, {
    userId: args.userId,
    websiteId: website.id,
    config: imported.config,
    fetchImpl: args.fetchImpl,
  });

  let finalWebsite = website;
  if (rehosted.length) {
    const second = await commitWebsiteDraft(admin, {
      p_actor_id: args.userId,
      p_website_id: website.id,
      p_expected_updated_at: website.updated_at,
      p_site_name: imported.siteName.slice(0, 120),
      p_template_id: imported.config.template.id,
      p_site_config: markWebsiteDraftAuthored(imported.config),
      p_plan: plan,
      p_operation: 'import',
      p_charge_trial: false,
    });
    if (second.error || !second.data?.website) {
      throw new Error(`Imported draft was created but its own-asset images could not be committed (${second.error?.code || 'no website returned'})`);
    }
    finalWebsite = second.data.website as SiteImportDraftResult['website'];
  }

  return { ...imported, website: finalWebsite, rehostedImages: rehosted, skippedImages: skipped };
}
