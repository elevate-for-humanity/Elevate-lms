import { NextRequest, NextResponse } from 'next/server';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { commitWebsiteDraft } from '@/lib/apps/website-builder-draft-commit';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { logger } from '@/lib/logger';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { hydrateProcessEnv } from '@/lib/secrets';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import { validateSiteConfig } from '@/lib/tenant/site-validation';
import { runAssetEngine } from '@/lib/website-builder/asset-engine';
import { createAssetEngineDeps } from '@/lib/website-builder/asset-engine/server';
import { isUntouchedProvisionedWebsite } from '@/lib/website-builder/draft-authorship';
import { generationResponse } from '@/lib/website-builder/generation-response';
import { buildTemplateSiteConfig } from '@/lib/website-builder/template-build';
import { getTemplateSummary } from '@/lib/website-builder/template-catalog';
import { websiteCatalog } from '@/lib/website-builder/design-choices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const PLAN_SITE_LIMITS: Record<string, number | null> = { starter: 1, professional: 3, enterprise: null };

function safeString(value: unknown, fallback = '', max = 160): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}

/**
 * "Use this template" — creates the customer's site draft FROM a
 * library template through the same composition/publish engine every
 * generated site uses: the authored template config is built by
 * lib/website-builder/template-build.ts, dressed by the asset engine
 * (brand kit in force, layouts assigned, pictures resolved through
 * generate-on-miss), validated, and committed as an 'import' — the
 * same no-charge draft operation the import flow uses, so starting
 * from a template never spends generation credits. The draft is
 * stamped as template sample content; the interview/claims step in
 * the editor replaces it with the customer's own verified material.
 */
async function _POST(request: NextRequest, signal: AbortSignal, context: { params: Promise<{ templateId: string }> }) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const { templateId } = await context.params;
  const summary = getTemplateSummary(templateId);
  if (!summary) return NextResponse.json({ error: 'Template not found' }, { status: 404 });

  await hydrateProcessEnv();
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const adminForReads = await requireAdminClient();
  const [access, sitesResult] = await Promise.all([
    getWebsiteBuilderAccess(user.id, supabase),
    adminForReads.from('user_websites').select('id, site_name, site_config, organization_id, subdomain, is_published, updated_at').eq('user_id', user.id).order('updated_at', { ascending: false }),
  ]);
  if (sitesResult.error) return NextResponse.json({ error: 'Could not load your existing websites. No new website was created.' }, { status: 503 });
  const ownedSites = sitesResult.data;

  if (!access.allowed) {
    return NextResponse.json(
      { error: 'Website Builder subscription or active trial required', reason: access.reason, upgradeUrl: access.upgradeUrl || '/store/apps/website-builder' },
      { status: 403 },
    );
  }

  const reusable = (ownedSites || []).find(isUntouchedProvisionedWebsite);
  const completedCount = (ownedSites || []).filter((site) => !isUntouchedProvisionedWebsite(site)).length;
  const plan = access.plan || 'starter';
  const limit = Object.hasOwn(PLAN_SITE_LIMITS, plan) ? PLAN_SITE_LIMITS[plan] : 1;
  if (!reusable && limit !== null && completedCount >= limit) {
    return NextResponse.json({ error: `${plan} plan allows ${limit} website${limit === 1 ? '' : 's'}`, upgradeUrl: '/store/apps/website-builder' }, { status: 409 });
  }

  const body = await request.json().catch(() => ({}));
  const businessName = safeString((body as Record<string, unknown>)?.businessName, '', 120);

  const built = buildTemplateSiteConfig(templateId, { businessName: businessName || undefined });
  if (!built) return NextResponse.json({ error: 'Template could not be built' }, { status: 404 });
  let config: TenantSiteConfig = built.config;
  const siteName = businessName || summary.sampleBusinessName;

  // Reserve the draft row first — the asset engine stores resolved
  // pictures under the site's own prefix, exactly as generation does.
  let engineWebsiteId: string | null = reusable?.id || null;
  let engineWebsiteUpdatedAt: string | null = reusable?.updated_at || null;
  if (!engineWebsiteId) {
    const { data: draftRow, error: draftError } = await adminForReads
      .from('user_websites')
      .insert({ user_id: user.id, site_name: siteName, site_config: config, template_id: config.template.id })
      .select('id, updated_at')
      .single();
    if (draftError || !draftRow?.id || !draftRow.updated_at) {
      return NextResponse.json({ error: 'Could not prepare the website draft. Please try again.', retryable: true }, { status: 503 });
    }
    engineWebsiteId = draftRow.id;
    engineWebsiteUpdatedAt = draftRow.updated_at;
  }

  signal.throwIfAborted();
  try {
    const engineDeps = await createAssetEngineDeps({
      userId: user.id,
      websiteId: engineWebsiteId,
      allowPlatformPeople: false,
    });
    signal.throwIfAborted();
    config = (await runAssetEngine(config, built.kit, engineDeps)).config;
  } catch (error) {
    if (signal.aborted) throw error;
    logger.error('[website-builder] template asset engine failed', error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json(
      { error: 'The template could not be dressed with its design and pictures. Please try again.', retryable: true },
      { status: 502 },
    );
  }

  config = ensureComposableSiteConfig(config);
  const catalog = websiteCatalog(config);
  if (catalog.length) config.products = catalog;
  const validation = validateSiteConfig(config, { forGeneration: true });
  // A template's sample statistics, testimonials, and prices are
  // claims about a fictional sample business — they can never be
  // pre-verified, and this route never marks them verified. The
  // platform's claims regime handles them exactly as it handles any
  // unverified claim in a draft: the draft saves, the claims panel
  // flags them, the interview/claims step replaces them with the
  // customer's own verified material, and publishing stays blocked
  // until they are verified (the save/publish routes re-load claims
  // from the registry as server authority). So claim-verification
  // findings are recorded on the draft, not treated as build
  // failures; every other validation error still blocks.
  const CLAIM_CODES = new Set(['unverified_public_claim', 'public_claim_value_mismatch']);
  const blockingErrors = validation.errors.filter((issue) => !CLAIM_CODES.has(issue.code));
  const deferredClaims = validation.errors.filter((issue) => CLAIM_CODES.has(issue.code));
  if (blockingErrors.length) {
    logger.warn('[website-builder] template draft failed validation', { templateId, errors: blockingErrors });
    return NextResponse.json(
      { error: 'The template draft failed website validation. Please try again.', validation: { ...validation, errors: blockingErrors }, retryable: true },
      { status: 422 },
    );
  }
  if (deferredClaims.length) {
    config.meta = {
      ...(config.meta || {}),
      templateClaimsPendingVerification: deferredClaims.slice(0, 100).map((issue) => ({
        code: issue.code, page: issue.page || null, sectionId: issue.sectionId || null, message: issue.message,
      })),
    };
  }

  signal.throwIfAborted();
  const admin = await requireAdminClient();
  signal.throwIfAborted();
  const { data: committed, error, requestId } = await commitWebsiteDraft(admin, {
    p_actor_id: user.id, p_website_id: engineWebsiteId, p_expected_updated_at: engineWebsiteUpdatedAt,
    p_site_name: siteName, p_template_id: config.template.id, p_site_config: config,
    p_plan: Object.hasOwn(PLAN_SITE_LIMITS, plan) ? plan : 'starter',
    p_operation: 'import', p_charge_trial: false,
  });
  if (error || !committed?.website) {
    return NextResponse.json(
      { error: 'Could not save the template draft. Refresh before trying again.', requestId },
      { status: error?.code === 'P0409' ? 409 : 503 },
    );
  }
  const site = committed.website;
  return NextResponse.json(
    {
      website: site, generated: true, templateId, editUrl: `/apps/website-builder/edit/${site.id}`,
      ...(deferredClaims.length ? { claimsPendingVerification: deferredClaims.length } : {}),
    },
    { status: reusable?.id ? 200 : 201 },
  );
}

const auditedUseTemplate = withApiAudit('/api/apps/website-builder/templates/[templateId]', _POST);

export async function POST(request: NextRequest, context: { params: Promise<{ templateId: string }> }) {
  return generationResponse(request, (signal) => auditedUseTemplate(request, signal, context));
}
