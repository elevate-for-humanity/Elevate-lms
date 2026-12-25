import { markWebsiteDraftAuthored } from '@/lib/website-builder/draft-authorship';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { validateFooterPresentationFields } from '@/lib/tenant/footer-presentation';
import { validateFooterContactFields } from '@/lib/tenant/footer-contact';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { buildDefaultSiteConfig, mergeSiteConfig } from '@/lib/tenant/default-site-config';
import { bridgeLegacyPatchIntoComposition } from '@/lib/tenant/legacy-composition-bridge';
import { validateSiteConfig, validateHeroBackdropFields } from '@/lib/tenant/site-validation';
import { findCrossTenantAssets, runPublishQa, type PublishQaResult } from '@/lib/website-builder/publish-qa';
import { correctLeakedPictures } from '@/lib/website-builder/asset-engine/correction';
import { isReservedTenantSubdomain } from '@/lib/tenant/middleware-tenant-routing';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { loadVerifiedWebsiteClaims } from '@/lib/tenant/website-claims';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SiteRow = {
  id: string;
  user_id: string | null;
  site_name: string | null;
  subdomain: string | null;
  site_config: unknown;
  is_published: boolean | null;
  updated_at: string | null;
};

function parseSubdomain(value: unknown): { valid: boolean; value: string | null } {
  if (typeof value !== 'string') return { valid: false, value: null };
  const slug = value.trim().toLowerCase();
  if (!slug) return { valid: true, value: null };
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) return { valid: false, value: null };
  return { valid: true, value: slug };
}

async function loadOwnedSite(supabase: Awaited<ReturnType<typeof requireAdminClient>>, websiteId: string, userId: string) {
  const { data: site, error } = await supabase
    .from('user_websites')
    .select('id, user_id, site_name, subdomain, site_config, is_published, updated_at')
    .eq('id', websiteId)
    .maybeSingle();
  if (error) return { site: null, error };
  if (!site || !(await canManageHostedWebsite(supabase, websiteId, userId))) return { site: null, error: null };
  return { site: site as SiteRow, error: null };
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ websiteId: string }> }) {
  const { websiteId } = await params;
  const supabase = await createClient();
  const verifiedSession2 = await getVerifiedUser(supabase);
  if (verifiedSession2.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession2.user;
  if (!user?.id) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const access = await getWebsiteBuilderAccess(user.id, supabase);
  if (!access.allowed) return NextResponse.json({ error: 'Website Builder subscription or active trial required', reason: access.reason }, { status: 403 });

  const admin = await requireAdminClient();
  const { site, error: readError } = await loadOwnedSite(admin, websiteId, user.id);
  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!site) return NextResponse.json({ error: 'Website not found' }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const siteName = typeof body.siteName === 'string' && body.siteName.trim() ? body.siteName.trim().slice(0, 120) : site.site_name || 'My Site';
  const base = buildDefaultSiteConfig({ organizationName: siteName });
  const existing = site.site_config && typeof site.site_config === 'object' ? mergeSiteConfig(base, site.site_config as Partial<TenantSiteConfig>) : base;
  const configPatch = body.siteConfig && typeof body.siteConfig === 'object' ? body.siteConfig as Partial<TenantSiteConfig> : {};
  const backdropErrors = [...validateHeroBackdropFields(configPatch), ...validateFooterContactFields(configPatch), ...validateFooterPresentationFields(configPatch)];
  if (backdropErrors.length) return NextResponse.json({ error: 'Invalid website presentation configuration.', validation: { valid: false, errors: backdropErrors } }, { status: 422 });
  const merged = markWebsiteDraftAuthored(bridgeLegacyPatchIntoComposition(mergeSiteConfig(existing, configPatch), configPatch, existing), existing);
  // Premium is the sole build standard (owner order, Dec 24, 2026): an
  // editor save upgrades any pre-gate simple-build site instead of
  // preserving the simple build.
  merged.meta = { ...merged.meta, designQuality: 'premium' };
  // Branding that arrives in the save payload was set deliberately in the
  // editor; record the choice so publish QA can tell a chosen palette from
  // the un-chosen scaffold defaults it blocks.
  if (configPatch.branding && typeof configPatch.branding === 'object') {
    merged.meta = { ...merged.meta, brandingExplicit: true };
  }

  // Verification state is server authority. Never trust claims embedded in a
  // browser-supplied site_config, even when the rest of the draft is editable.
  try {
    merged.claims = await loadVerifiedWebsiteClaims(admin, websiteId);
  } catch {
    return NextResponse.json({ error: 'Claim verification service is unavailable; the website was not saved or published.' }, { status: 503 });
  }

  // Picture cure, never a picture block (owner correction, Dec 25,
  // 2026): a wrong or leaked picture in this build — another site's
  // upload, another business's photography, the old shared pool — is
  // substituted in place with the right owned picture (or the platform
  // brand card), and the cure is logged on the saved config. The save
  // and the publish proceed; the ownership check below then judges the
  // corrected build, which no longer references any leaked picture.
  correctLeakedPictures(merged, { websiteId, ownerUserId: site.user_id || undefined });

  // Asset ownership is enforced at selection time, not only at publish
  // (owner order, Dec 25, 2026): a save — draft or publish — that references
  // an image uploaded to a different website is refused with the named
  // reason, so another site's photos cannot enter this site's draft at all.
  const crossTenantAssets = findCrossTenantAssets(merged, { websiteId, ownerUserId: site.user_id || undefined });
  if (crossTenantAssets.length) {
    return NextResponse.json({
      error: 'This website references images uploaded to a different website. Remove them before saving.',
      validation: { valid: false, errors: crossTenantAssets },
    }, { status: 422 });
  }


  let requestedSubdomain: string | null | undefined;
  if (body.subdomain !== undefined) {
    const parsed = parseSubdomain(body.subdomain);
    if (!parsed.valid) return NextResponse.json({ error: 'Subdomain can contain only letters, numbers, and hyphens' }, { status: 400 });
    requestedSubdomain = parsed.value;
    if (requestedSubdomain && isReservedTenantSubdomain(requestedSubdomain)) {
      return NextResponse.json({ error: 'That subdomain is reserved' }, { status: 400 });
    }
    if (requestedSubdomain) {
      const { data: taken } = await admin.from('user_websites').select('id').eq('subdomain', requestedSubdomain).neq('id', websiteId).maybeSingle();
      if (taken) return NextResponse.json({ error: 'That subdomain is already in use' }, { status: 409 });
    }
  }

  // Publishing runs the full hardened QA (owner order, Dec 25, 2026):
  // structural validation, asset-ownership/imagery/design rules, and
  // rendered-size sanity. Picture defects are auto-corrected by the
  // gate on a working copy (owner correction, Dec 25, 2026 — pictures
  // are cured, never blocked), and the corrected config is what gets
  // saved and published, with the corrections returned to the caller
  // and recorded on the config's own meta.pictureSubstitutions
  // ledger. A non-picture failure still blocks the publish with the
  // named reasons; drafts remain saveable without QA.
  let validation = body.publish === true
    ? await runPublishQa(merged, { websiteId, ownerUserId: site.user_id || undefined })
    : validateSiteConfig(merged);
  const effectiveConfig = body.publish === true ? ((validation as PublishQaResult).config ?? merged) : merged;
  const corrections = body.publish === true ? ((validation as PublishQaResult).corrections ?? []) : [];
  if (body.publish === true) {
    const target = requestedSubdomain !== undefined ? requestedSubdomain : site.subdomain;
    if (!target) return NextResponse.json({ error: 'Choose a valid subdomain before publishing' }, { status: 400 });
    if (!validation.valid) {
      return NextResponse.json({
        error: 'Website failed pre-publish QA. Fix the blocking issues before publishing.',
        validation,
      }, { status: 422 });
    }
  }

  const reason = body.publish === true ? 'publish' : body.publish === false ? 'unpublish' : 'save';
  const { data: result, error: saveError } = await admin.rpc('save_website_builder_site', {
    p_website_id: websiteId,
    p_actor_id: user.id,
    p_expected_updated_at: site.updated_at,
    p_site_name: siteName,
    p_subdomain: requestedSubdomain !== undefined ? requestedSubdomain : site.subdomain,
    p_site_config: effectiveConfig,
    p_publish: typeof body.publish === 'boolean' ? body.publish : null,
    p_reason: reason,
  });
  if (saveError) {
    const status = saveError.code === 'P0409' || saveError.code === '23505' ? 409 : 503;
    return NextResponse.json({ error: status === 409 ? 'The website or public address changed. Refresh before saving.' : 'The website could not be saved. No changes were committed.' }, { status });
  }
  const saved = result?.website;
  const backupRevisionId = result?.backupRevisionId;
  if (!saved || !backupRevisionId) return NextResponse.json({ error: 'Website save receipt unavailable.' }, { status: 503 });

  validation = validateSiteConfig(saved.site_config as TenantSiteConfig);
  const published = saved.is_published ? await loadPublishedWebsiteSnapshot(admin, { websiteId }) : null;
  const publicUrl = published ? `/sites/${published.subdomain}` : null;
  return NextResponse.json({ website: saved, publicUrl, validation, backupRevisionId, corrections });
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ websiteId: string }> }) {
  const { websiteId } = await params;
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const access = await getWebsiteBuilderAccess(user.id, supabase);
  if (!access.allowed) return NextResponse.json({ error: 'Website Builder subscription or active trial required', reason: access.reason }, { status: 403 });

  const admin = await requireAdminClient();
  const { site, error: readError } = await loadOwnedSite(admin, websiteId, user.id);
  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!site) return NextResponse.json({ error: 'Website not found' }, { status: 404 });

  const { error } = await admin.from('user_websites').delete().eq('id', websiteId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

